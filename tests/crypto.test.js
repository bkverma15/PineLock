// Run with node --test on Node.js 22+.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const Pine = require('../src/crypto.js');
const pass = 'some long password! 🌲';
const chunk = 4 * 1024 * 1024;
function source(length) {
  const bytes = new Uint8Array(length);
  for (let i=0; i<length; i+=chunk) bytes[i] = 1 + i/chunk;
  return new File([bytes], '雪-pine photo.mp4');
}
async function processFile(file, encrypt, key=pass) {
  const task = await Pine.prepare(file, key, encrypt, new AbortController().signal);
  const parts = [];
  let progress = 0;
  await task.run(data => parts.push(data), f => {
    assert.ok(progress < f && f <= 1);
    progress = f;
  });
  assert.equal(progress,1);
  return new File(parts,task.name);
}
for (const n of [1,chunk,chunk+1,chunk*2+1000]) {
  test('round trip ' + n + ' bytes',async () => {
    const file = source(n);
    const packed = await processFile(file,true);
    assert.equal(packed.size,Pine.packedSize(n));
    assert.match(packed.name,/^PineLock-[\da-f]+\.pine$/);
    assert.equal(Buffer.from(await packed.arrayBuffer()).includes(file.name),false);
    const result = await processFile(packed,false);
    assert.equal(result.name,file.name);
    assert.equal(Buffer.compare(Buffer.from(await result.arrayBuffer()),Buffer.from(await file.arrayBuffer())),0);
  });
}
test('each encryption is randomized and incorrect passwords fail',async () => {
  const a = await processFile(source(100),true), b = await processFile(source(100),true);
  assert.notDeepEqual(await a.arrayBuffer(),await b.arrayBuffer());
  await assert.rejects(processFile(a,false,pass+' '),Pine.FileError);
});
test('reject corruption, truncation, appended data and reordered records',async () => {
  const box = await processFile(source(chunk*2),true);
  const bytes = new Uint8Array(await box.arrayBuffer());
  const header = 33, start = header + 1040, second = start + chunk + 16;
  for (const pos of [0,8,15,32,header,start,bytes.length-1]) {
    bytes[pos] ^= 1;
    await assert.rejects(processFile(new Blob([bytes]),false),Pine.FileError);
    bytes[pos] ^= 1;
  }
  for (const modified of [
    box.slice(0,-1), new Blob([box,'0']),
    new Blob([box.slice(0,start),box.slice(second),box.slice(start,second)])
  ]) await assert.rejects(processFile(modified,false),Pine.FileError);
});
test('cancellation stops processing and prevents reuse of a key/nonce pair', async () => {
  const controller = new AbortController();
  const task = await Pine.prepare(source(chunk+2),pass,true,controller.signal);
  await assert.rejects(task.run(()=>{}, () => controller.abort()),{name:'AbortError'});
  await assert.rejects(task.run(()=>{},()=>{}),/only run once/);
});
test('unsupported files fail before decryption',async () => {
  assert.equal(Pine.typeFor('abc.exe'),undefined);
  assert.equal(Pine.typeFor('my.panorama.HEIC'),'image/heic');
  await assert.rejects(Pine.checkHeader(source(1024)),Pine.FileError);
});
