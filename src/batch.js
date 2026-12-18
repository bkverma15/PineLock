// Keep each item independently compatible with the original PineLock format.
// ZIP is only a container. Never decompress or extract paths supplied by a ZIP.
const Batch = (() => {
  const options = {useWebWorkers:false, useCompressionStream:false};
  const maxFiles = 1000;
  const invalidZip = 'Choose a ZIP made by PineLock or select the individual .pine files.';

  async function unpack(source, remaining) {
    const reader = new zip.ZipReader(new zip.BlobReader(source), {...options, strictness:'strict'});
    const files = [];
    try {
      for await (const entry of reader.getEntriesGenerator()) {
        if (files.length >= remaining) throw new Pine.FileError('Use batches of up to ' + maxFiles + ' files.');
        if (entry.encrypted || entry.directory || entry.compressionMethod !== 0 ||
            !/^PineLock-[a-f0-9]{16}\.pine$/.test(entry.filename) ||
            entry.compressedSize !== entry.uncompressedSize) throw Error();
        // Read structural metadata only. The slice is authenticated by Pine.prepare and run.
        await entry.getData(undefined, {checkOverlappingEntryOnly:true});
        const start = entry.localDirectory.dataOffset, end = start + entry.compressedSize;
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
            start < 0 || end > source.size || end <= start) throw Error();
        files.push(new File([source.slice(start, end)], entry.filename));
      }
      if (!files.length) throw Error();
      return files;
    } catch (e) {
      if (e instanceof Pine.FileError) throw e;
      throw new Pine.FileError(invalidZip);
    } finally {
      await reader.close();
    }
  }

  function unique(name, used) {
    // safeName in Pine strips separators. Also avoid device names on Windows.
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name)) name = '_' + name;
    const dot = name.lastIndexOf('.');
    let result = name;
    for (let n = 2; used.has(result.normalize().toLowerCase()); n++) {
      result = name.slice(0, dot) + ' (' + n + ')' + name.slice(dot);
    }
    used.add(result.normalize().toLowerCase());
    return result;
  }

  // Backpressure from the destination limits the amount of media held in memory.
  async function add(writer, task, name, encrypt, progress, signal) {
    const pipe = new TransformStream();
    const sink = pipe.writable.getWriter();
    const copy = async () => {
      try {
        await task.run(data => sink.write(new Uint8Array(data)), progress);
        await sink.close();
      } catch (e) {
        await sink.abort(e).catch(() => {});
        throw e;
      }
    };
    const uncompressedSize = encrypt ? Pine.packedSize(task.size) : task.size;
    try {
      await Promise.all([writer.add(name, pipe.readable, {uncompressedSize, signal}), copy()]);
    } catch (e) {
      await sink.abort(e).catch(() => {});
      throw e;
    }
  }

  function prepare(files, password, encrypt, signal, current) {
    const size = files.reduce((n,f) => n + (encrypt ? f.size : Pine.mediaSize(f.size)), 0);
    const name = encrypt ? 'PineLock-encrypted.zip' : 'PineLock-restored.zip';
    async function run(write, progress) {
      const writer = new zip.ZipWriter(new WritableStream({write}), {
        ...options, level:0, bufferedWrite:false, extendedTimestamp:false
      });
      const used = new Set();
      for (const [i, file] of files.entries()) {
        signal.throwIfAborted();
        current(i);
        try {
          const task = await Pine.prepare(file, password, encrypt, signal);
          signal.throwIfAborted();
          const update = fraction => progress((i + fraction) / files.length);
          await add(writer, task, unique(task.name, used), encrypt, update, signal);
        } catch (e) {
          signal.throwIfAborted();
          const detail = e instanceof Pine.FileError ? e.message : 'Check file access and free space.';
          const failure = new Pine.FileError('File ' + (i+1) + ' (' + file.name + '): ' + detail);
          failure.index = i;
          throw failure;
        }
      }
      signal.throwIfAborted();
      await writer.close();
    }
    return {name, size, type:'application/zip', count:files.length, run};
  }

  return {prepare, unpack, maxFiles};
})();
