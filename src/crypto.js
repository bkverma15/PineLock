// PineLock format v1. All binary sizes are in bytes.
const Pine = (() => {
  const encoder = new TextEncoder();
  const magic = encoder.encode("PINELOCK\x01");
  const tag = 16, chunk = 4 * 1024 * 1024, metadata = 1024;
  const headerSize = magic.length + 16 + 8;
  const dataOffset = headerSize + metadata + tag;
  const maxSize = 32 * 1024 ** 3;
  const packedSize = size => dataOffset + size + tag * Math.ceil(size / chunk);
  // Used only to estimate the batch size. Decryption verifies the stored size.
  const mediaSize = length => {
    const body = length - dataOffset;
    return Math.max(0, body - tag * Math.ceil(body / (chunk + tag)));
  };
  const random = n => crypto.getRandomValues(new Uint8Array(n));
  const formats = {
    'image/jpeg':'jpg jpeg jfif jpe', 'image/png':'png apng', 'image/gif':'gif',
    'image/avif':'avif', 'image/webp':'webp', 'image/bmp':'bmp', 'image/heic':'heic',
    'image/heif':'heif', 'image/tiff':'tiff tif', 'image/jxl':'jxl', 'image/x-icon':'ico',
    'application/octet-stream':'raw cr2 cr3 nef arw dng orf rw2 raf',
    'video/mp4':'mp4 m4v', 'video/webm':'webm', 'video/quicktime':'mov qt',
    'video/x-matroska':'mkv', 'video/x-msvideo':'avi', 'video/3gpp':'3gp 3gpp',
    'video/3gpp2':'3g2', 'video/mpeg':'mpg mpeg', 'video/ogg':'ogv',
    'video/x-ms-wmv':'wmv', 'video/mp2t':'mts m2ts ts', 'video/x-flv':'flv'
  };
  function typeFor(name) {
    const ext = /\.([a-z\d]+)$/i.exec(name)?.[1].toLowerCase();
    return Object.keys(formats).find(t => formats[t].split(' ').includes(ext));
  }
  function safeName(name) {
    return name.replace(/[\u0000-\u001f\u007f/\\:*?"<>|\u202a-\u202e\u2066-\u2069]/g, '_')
               .replace(/^[. ]+/, '_');
  }

  class FileError extends Error {}
  async function read(file, start, length) {
    const bytes = new Uint8Array(await file.slice(start, start + length).arrayBuffer());
    if (bytes.length !== length) throw new FileError("The file changed or is incomplete. Choose it again.");
    return bytes;
  }
  async function checkHeader(file) {
    if (file.size < dataOffset || file.size > packedSize(maxSize))
      throw new FileError("Choose a complete PineLock file up to 32 GB.");
    const header = await read(file, 0, headerSize);
    if (!magic.every((byte, i) => byte === header[i]))
      throw new FileError("Choose a .pine file created by PineLock.");
    return header;
  }

  // Use a fresh key per file and a distinct nonce per record, including metadata.
  async function prepare(file, password, encrypt, signal) {
    signal.throwIfAborted();
    const header = encrypt ? new Uint8Array([...magic, ...random(24)]) : await checkHeader(file);
    const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await crypto.subtle.deriveKey({
      name:'PBKDF2', hash:'SHA-256', iterations:600000,
      salt:header.slice(magic.length, magic.length + 16)
    }, material, {name:'AES-GCM', length:256}, false, [encrypt ? 'encrypt' : 'decrypt']);
    async function transform(bytes, index) {
      signal.throwIfAborted();
      const iv = new Uint8Array(12);
      iv.set(header.slice(-8));
      new DataView(iv.buffer).setUint32(8, index);
      const params = {name:'AES-GCM', iv, additionalData:header, tagLength:128};
      if (encrypt) return crypto.subtle.encrypt(params, key, bytes);
      try {
        return await crypto.subtle.decrypt(params, key, bytes);
      } catch {
        throw new FileError("Wrong password or damaged file. Check both and try again.");
      }
    }
    let name, size, type, box;
    if (encrypt) {
      size = file.size;
      if (!typeFor(safeName(file.name)) || !size || size > maxSize)
        throw new FileError("Choose a nonempty image or video up to 32 GB.");
      const description = encoder.encode(JSON.stringify({name:safeName(file.name), size}));
      if (description.length > metadata) throw new FileError("Shorten the filename and try again.");
      const padded = new Uint8Array(metadata);
      padded.set(description);
      box = await transform(padded, 0);
      name = 'PineLock-' + Array.from(random(8), n => n.toString(16).padStart(2, '0')).join('') + '.pine';
      type = 'application/octet-stream';
    } else {
      const info = await transform(await read(file, headerSize, metadata + tag), 0);
      try {
        ({name, size} = JSON.parse(new TextDecoder().decode(info).replace(/\0+$/, '')));
        name = safeName(name);
        type = typeFor(name);
        if (!type || !Number.isSafeInteger(size) || size < 1 || size > maxSize ||
            file.size !== packedSize(size)) throw Error();
      } catch {
        throw new FileError("This file is damaged or incomplete. Try another copy.");
      }
    }
    // The authenticated size fixes the exact number and length of ordered records.
    let used = false;
    async function run(write, progress) {
      if (used) throw Error("A file operation can only run once.");
      used = true;
      signal.throwIfAborted();
      if (encrypt) {
        await write(header);
        await write(box);
      }
      let position = encrypt ? 0 : dataOffset;
      for (let offset = 0, index = 1; offset < size; offset += chunk, index++) {
        signal.throwIfAborted();
        const count = Math.min(chunk, size - offset) + (encrypt ? 0 : tag);
        const output = await transform(await read(file, position, count), index);
        signal.throwIfAborted();
        await write(output);
        position += count;
        progress(Math.min(1, (offset + chunk) / size));
      }
      signal.throwIfAborted();
    }
    return {name, size, type, run};
  }
  return {prepare, typeFor, checkHeader, random, FileError, maxSize, packedSize, mediaSize};
})();
if (typeof module !== 'undefined') module.exports = Pine;
