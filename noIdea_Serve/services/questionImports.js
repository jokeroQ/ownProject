const { Readable } = require('node:stream');
const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
const LIMIT = 1000;
function text(value, label, max, required = false) {
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) fail(`${label}格式不正确或超过${max}字`);
  const result = value.replace(/\r\n?/g, '\n').trim();
  if (required && !result) fail(`${label}不能为空`);
  return result;
}
function validateQuestion(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !['question', 'answer', 'categoryId'].includes(key))) fail('题目信息格式不正确');
  return { question: text(input.question, '题目', 5000, true), answer: text(input.answer ?? '', '答案', 20000) };
}
function decode(buffer) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer).replace(/^\uFEFF/, ''); }
  catch { fail('请将文件保存为 UTF-8 编码后上传'); }
}
// Inspect ZIP sizes before ExcelJS inflates the archive. No files are extracted to disk.
function checkWorkbook(buffer) {
  let end = -1;
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 65557); index--) {
    if (buffer.readUInt32LE(index) === 0x06054b50 && index + 22 + buffer.readUInt16LE(index + 20) === buffer.length) { end = index; break; }
  }
  if (end < 0 || buffer.readUInt16LE(end + 4) || buffer.readUInt16LE(end + 6)) fail('Excel 文件格式不正确');
  const count = buffer.readUInt16LE(end + 10), size = buffer.readUInt32LE(end + 12);
  let offset = buffer.readUInt32LE(end + 16), total = 0;
  if (!count || count > 128 || offset + size > end) fail('Excel 文件内容过大或格式不支持');
  for (let i = 0; i < count; i++) {
    if (offset + 46 > end || buffer.readUInt32LE(offset) !== 0x02014b50) fail('Excel 文件格式不正确');
    total += buffer.readUInt32LE(offset + 24);
    if (total > 12 * 1024 * 1024 || buffer.readUInt16LE(offset + 8) & 1) fail('Excel 解压内容不能超过12MB，且不能加密');
    offset += 46 + buffer.readUInt16LE(offset + 28) + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
  if (offset > end) fail('Excel 文件格式不正确');
}
function cellText(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value.richText)) return value.richText.map(item => item.text).join('');
  fail('单元格只支持文本或数字，请将公式、日期或链接转换为文本');
}
function tableRows(rows) {
  const header = rows.shift()?.map(value => value.trim());
  if (!header || !['题目', 'question'].includes(header[0]) || !['答案', 'answer'].includes(header[1]) || header.slice(2).some(Boolean)) fail('第一行应为“题目,答案”，或 question,answer 两列');
  return rows.filter(row => row.some(value => value.trim())).map(row => {
    if (row.slice(2).some(Boolean)) fail('每行只支持题目和答案两列');
    return { question: row[0] || '', answer: row[1] || '' };
  });
}
async function parseImport(buffer, format) {
  if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 2 * 1024 * 1024) fail('请选择不超过2MB的题库文件');
  if (!['json', 'csv', 'xlsx'].includes(format)) fail('仅支持 .xlsx、.csv、.json 文件');
  let items;
  if (format === 'json') {
    try { items = JSON.parse(decode(buffer)); } catch (error) { if (error.status) throw error; fail('JSON 格式不正确，请使用题库模板'); }
    if (!Array.isArray(items)) fail('JSON 顶层必须是题目数组');
  } else {
    const ExcelJS = require('exceljs');
    const workbook = new ExcelJS.Workbook();
    let sheet;
    try {
      if (format === 'xlsx') {
        checkWorkbook(buffer);
        await workbook.xlsx.load(buffer);
        if (workbook.worksheets.length !== 1) fail('每次请上传只含一个工作表的题库');
        sheet = workbook.worksheets[0];
      } else sheet = await workbook.csv.read(Readable.from([decode(buffer)]), { map: value => value, parserOptions: { strictColumnHandling: true } });
      if (!sheet || sheet.rowCount > LIMIT + 1 || sheet.columnCount > 16) fail('单次最多导入1000道题目，请拆分题库');
      const rows = [];
      sheet.eachRow({ includeEmpty: true }, row => rows.push(Array.from({ length: Math.max(2, row.cellCount) }, (_, index) => cellText(row.getCell(index + 1).value))));
      items = tableRows(rows);
    } catch (error) { if (error.status) throw error; fail('文件读取失败，请检查格式或使用模板重新保存'); }
  }
  if (!items.length || items.length > LIMIT) fail('单次请导入1–1000道题目');
  return items.map((item, index) => {
    try {
      if (item && Object.hasOwn(item, 'categoryId')) fail('文件内不支持指定分类，请在上传时选择分类');
      return validateQuestion(item);
    } catch (error) { fail(`第${index + 1}道题：${error.message}；本次未导入任何题目`); }
  });
}
module.exports = { parseImport, validateQuestion, text };
