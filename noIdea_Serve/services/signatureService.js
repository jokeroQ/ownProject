const { Op } = require('sequelize');
const sharp = require('sharp');
const { UserSignature } = require('../models');

const attributes = ['id', 'name', 'created_at'];
const pageSize = 20;
const timestamp = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function signatureId(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{0,9}$/.test(value) || Number(value) > 2147483647) {
    fail(400, '签名记录编号不正确');
  }
  return Number(value);
}

const metadata = row => ({ id: row.id, name: row.name, createdAt: row.created_at });

async function findSignature(userId, id, selectedFields) {
  const row = await UserSignature.findOne({
    where: { id: signatureId(id), user_id: userId },
    attributes: selectedFields,
  });
  if (!row) fail(404, '未找到签名记录');
  return row;
}

function timestampCursor(value) {
  const parts = typeof value === 'string' ? value.split('/') : [];
  const createdAt = new Date(parts[0]);
  if (parts.length !== 2 || Number.isNaN(createdAt.getTime()) || createdAt.toISOString() !== parts[0]) {
    fail(400, '签名历史分页位置不正确');
  }
  return { createdAt, id: signatureId(parts[1]) };
}

exports.list = async (userId, { before, order, cursor }) => {
  const where = { user_id: userId };
  const direction = order === 'asc' ? 'ASC' : 'DESC';
  if (order === undefined) {
    if (cursor !== undefined) fail(400, '签名历史分页位置不正确');
    if (before !== undefined) where.id = { [Op.lt]: signatureId(before) };
  } else {
    if (order !== 'asc' && order !== 'desc') fail(400, '签名历史排序方式不正确');
    if (before !== undefined) fail(400, '签名历史分页位置不正确');
    if (cursor !== undefined) {
      const { createdAt, id } = timestampCursor(cursor);
      const comparison = order === 'asc' ? Op.gt : Op.lt;
      where[Op.or] = [
        { created_at: { [comparison]: createdAt } },
        { created_at: createdAt, id: { [comparison]: id } },
      ];
    }
  }
  const rows = await UserSignature.findAll({
    where,
    attributes,
    order: order === undefined ? [['id', 'DESC']] : [['created_at', direction], ['id', direction]],
    limit: pageSize + 1,
  });
  const items = rows.slice(0, pageSize).map(metadata);
  const last = rows.length > pageSize ? rows[pageSize - 1] : null;
  if (order === undefined) return { items, nextBefore: last?.id ?? null };
  return { items, nextCursor: last ? `${last.created_at.toISOString()}/${last.id}` : null };
};

exports.create = async (userId, buffer) => {
  if (!Buffer.isBuffer(buffer) || !buffer.length) fail(400, '请提交有效的 PNG 签名');
  let image;
  try {
    const png = sharp(buffer, { limitInputPixels: 5000000 });
    const info = await png.metadata();
    if (info.format !== 'png' || (info.pages || 1) > 1) fail(400, '请提交有效的 PNG 签名');
    image = await png.flatten({ background: '#ffffff' }).png().toBuffer();
  } catch (error) {
    if (error.status === 400) throw error;
    fail(400, '签名图片无法读取或尺寸过大');
  }
  const now = new Date();
  now.setMilliseconds(0);
  return metadata(await UserSignature.create({
    user_id: userId,
    name: timestamp.format(now),
    created_at: now,
    image,
  }));
};

exports.image = async (userId, id) => (await findSignature(userId, id, ['id', 'image'])).image;

exports.rename = async (userId, id, value) => {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) {
    fail(400, '请输入 1–80 个字符的签名名称');
  }
  await UserSignature.update({ name }, { where: { id: signatureId(id), user_id: userId } });
  return metadata(await findSignature(userId, id, attributes));
};

exports.remove = async (userId, value) => {
  const id = signatureId(value);
  const deleted = await UserSignature.destroy({ where: { id, user_id: userId } });
  if (!deleted) fail(404, '未找到签名记录');
  return { id };
};
