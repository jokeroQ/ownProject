// Minimal provider that can later be backed by your own database or collection job.
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { timingSafeEqual } = require('node:crypto');

function createProvider({ file, token }) {
  if (!token || /[\r\n]/.test(token)) throw new Error('请先设置 SERIES_PROVIDER_TOKEN');
  const expected = Buffer.from(`Bearer ${token}`);
  return http.createServer(async (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    const reply = (status, value) => { res.writeHead(status); res.end(JSON.stringify(value)); };
    const provided = Buffer.from(req.headers.authorization || '');
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return reply(401, { message: '接口凭据不正确' });
    const url = new URL(req.url, 'http://127.0.0.1');
    if (req.method !== 'GET' || url.pathname !== '/episodes') return reply(404, { message: '接口不存在' });
    const id = url.searchParams.get('id');
    if (!id || !/^[a-z][a-z0-9_-]{1,31}:[\w-]{1,64}$/.test(id)) return reply(400, { message: '缺少有效作品 id' });
    try {
      // Read on each request: replacing the file with the latest snapshot updates
      // episodes without restarting. Use an atomic file replacement in a collector.
      if ((await fs.stat(file)).size > 10 * 1024 * 1024) throw new Error('片源文件不能超过10MB');
      const data = JSON.parse(await fs.readFile(file, 'utf8'));
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('片源文件应为按作品ID索引的对象');
      const manifest = Object.hasOwn(data, id) ? data[id] : null;
      reply(200, { id, sources: manifest?.sources || [] });
    } catch {
      reply(503, { message: '片源数据暂不可用，请检查文件格式' });
    }
  });
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('用法：node scripts/series-provider-example.js 片源JSON文件'); process.exitCode = 1; }
  else {
    try {
      const server = createProvider({ file: path.resolve(file), token: process.env.SERIES_PROVIDER_TOKEN });
      server.on('error', error => { console.error('片源服务启动失败：', error.code || '未知错误'); process.exitCode = 1; });
      server.listen(3100, '127.0.0.1', () => console.log('片源示例接口：http://127.0.0.1:3100/episodes，仅本机访问'));
    } catch (error) { console.error(error.message); process.exitCode = 1; }
  }
}

module.exports = { createProvider };
