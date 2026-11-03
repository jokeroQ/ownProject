const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseImport, validateQuestion } = require('../services/questionImports');
const buf = value => Buffer.from(value);
test('题库输入：纯文本、多行与空答案，拒绝冒充归属和超长内容', () => {
  assert.deepEqual(validateQuestion({ question: '  解释闭包\r\n和作用域  ', answer: '一\r\n二' }), { question: '解释闭包\n和作用域', answer: '一\n二' });
  assert.equal(validateQuestion({ question: '无答案' }).answer, '');
  for (const input of [null, [], { question: '' }, { question: 3 }, { question: 'x', user_id: 2 }, { question: 'x', answer: '\0' }, { question: 'x'.repeat(5001) }, { question: 'x', answer: 'a'.repeat(20001) }]) assert.throws(() => validateQuestion(input), { status: 400 });
});
test('JSON：严格数组、逐行错误、UTF-8、空题库及数量限制', async () => {
  assert.deepEqual(await parseImport(buf('\uFEFF[{"question":"一","answer":"二"},{"question":"三"}]'), 'json'), [{ question: '一', answer: '二' }, { question: '三', answer: '' }]);
  for (const data of ['{}', '[]', 'bad-json', '[{"question":"一"},{"question":" "}]', '[{"question":"一","categoryId":3}]', JSON.stringify(Array.from({ length: 1001 }, () => ({ question: '一' })))]) await assert.rejects(parseImport(buf(data), 'json'), { status: 400 });
  await assert.rejects(parseImport(buf('[{"question":"一"},{"question":" "}]'), 'json'), /第2道题/);
  await assert.rejects(parseImport(Buffer.from([0xff, 0xff]), 'json'), /UTF-8/);
  await assert.rejects(parseImport(Buffer.alloc(2097153), 'json'), /2MB/);
  await assert.rejects(parseImport(buf('abc'), 'txt'), /仅支持/);
});
test('CSV：中文、BOM、引号、多行、前导零和公式形文本不被改变', async () => {
  const items = await parseImport(buf('\uFEFF"题目","答案"\r\n"中文,""引号""\n换行","=SUM(1,2)"\r\n"00123",""\r\n'), 'csv');
  assert.deepEqual(items, [{ question: '中文,"引号"\n换行', answer: '=SUM(1,2)' }, { question: '00123', answer: '' }]);
  await assert.rejects(parseImport(buf('问题,答案\r\nx,y'), 'csv'), /第一行/);
  await assert.rejects(parseImport(buf('题目,答案\r\nx,y,z'), 'csv'), { status: 400 });
});
test('Excel：读取真实工作簿、保留文本与富文本，拒绝公式、多工作表和压缩异常', async () => {
  const ExcelJS = require('exceljs'); const workbook = new ExcelJS.Workbook(), sheet = workbook.addWorksheet('题库');
  sheet.addRow(['题目', '答案']); sheet.addRow(['题目一', '中文\n答案']); sheet.addRow([{ richText: [{ text: '富' }, { text: '文本' }] }, '']);
  assert.deepEqual(await parseImport(Buffer.from(await workbook.xlsx.writeBuffer()), 'xlsx'), [{ question: '题目一', answer: '中文\n答案' }, { question: '富文本', answer: '' }]);
  sheet.addRow(['公式', { formula: '1+1', result: 2 }]);
  await assert.rejects(parseImport(Buffer.from(await workbook.xlsx.writeBuffer()), 'xlsx'), /转换为文本/);
  sheet.spliceRows(4, 1); workbook.addWorksheet('额外表');
  await assert.rejects(parseImport(Buffer.from(await workbook.xlsx.writeBuffer()), 'xlsx'), /一个工作表/);
  await assert.rejects(parseImport(buf('not-a-zip'), 'xlsx'), /格式不正确/);
});
