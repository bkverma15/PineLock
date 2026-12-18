(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const password = $('password'), repeat = $('confirm'), picker = $('picker');
  const folderPicker = $('folderPicker');
  $('folderActions').hidden = !('webkitdirectory' in folderPicker);
  $('folder').onclick = () => folderPicker.click();
  folderPicker.onchange = () => {
    const selected = Array.from(folderPicker.files);
    folderPicker.value = '';
    if (!selected.length) return;
    const compatible = selected.filter(f => encrypt ? Pine.typeFor(f.name) : /\.(pine|zip)$/i.test(f.name));
    if (!compatible.length) {
      error(encrypt ? 'This folder has no supported images or videos.' : 'This folder has no .pine files or ZIPs.');
      return;
    }
    select(compatible);
  };
  const available = !!(window.crypto?.subtle && window.isSecureContext);
  const canStream = 'showSaveFilePicker' in window && window.top === window;
  const canChooseDirectory = 'showDirectoryPicker' in window && window.top === window;
  let destination = null;
  const readWrite = {mode:'readwrite'};

  async function folderPreference(action, value) {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('pinelock-preferences', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('settings');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction('settings', action === 'get' ? 'readonly' : 'readwrite');
        const store = transaction.objectStore('settings');
        const request = action === 'put' ? store.put(value, 'save-folder') : store[action]('save-folder');
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      db.close();
    }
  }

  function showDestination(note = '') {
    $('destinationLabel').textContent = (destination ? 'Save to: ' + destination.name : 'Save to browser downloads') + note;
    $('clearDestination').hidden = !destination;
    $('setDestination').lastChild.textContent = destination ? 'Change folder' : 'Set save folder';
  }

  async function configureDestination(clear) {
    $('setDestination').disabled = $('clearDestination').disabled = true;
    try {
      if (clear) {
        await folderPreference('delete').catch(() => {});
        destination = null;
        showDestination();
      } else {
        destination = await window.showDirectoryPicker(readWrite);
        try {
          await folderPreference('put', destination);
          showDestination();
        } catch {
          showDestination(' (this tab only)');
        }
      }
    } catch (e) {
      if (e.name !== 'AbortError') error('Could not access that folder. Choose a different folder.');
    } finally {
      $('setDestination').disabled = $('clearDestination').disabled = false;
    }
  }

  if (canChooseDirectory) {
    $('destination').hidden = false;
    $('setDestination').disabled = true;
    folderPreference('get').then(saved => {
      destination = saved || null;
      showDestination();
    }).catch(() => {}).finally(() => { $('setDestination').disabled = false; });
    $('setDestination').onclick = () => configureDestination(false);
    $('clearDestination').onclick = () => configureDestination(true);
  }

  async function newOutput(folder, name) {
    const dot = name.lastIndexOf('.');
    let candidate = name;
    for (;;) {
      try {
        await folder.getFileHandle(candidate);
      } catch (e) {
        if (e.name === 'NotFoundError') return folder.getFileHandle(candidate, {create:true});
        if (e.name !== 'TypeMismatchError') throw e;
      }
      const suffix = Array.from(Pine.random(6), byte => byte.toString(16).padStart(2, '0')).join('');
      candidate = name.slice(0, dot) + '-' + suffix + name.slice(dot);
    }
  }
  const memoryLimit = 256 * 1024 ** 2;
  const limitText = canStream
    ? 'Select up to 32 GB of media in total. Above 256 MB, choose a new location to save directly to disk.'
    : 'Select up to 256 MB of media in total, subject to available memory. For larger files, open PineLock in desktop Chrome or Edge.';
  $('limits').textContent = limitText + ' The maximum is ' + Batch.maxFiles + ' files per batch.';
  let encrypt = true, files = [], generated = false, selectionId = 0;
  let job = null, url = null, pending = null;
  const sourceNames = new WeakMap();
  const format = bytes => {
    const i = Math.min(3, Math.floor(Math.log2(Math.max(1,bytes))/10));
    return +(bytes/1024**i).toFixed(2) + ' ' + ['B','KB','MB','GB'][i];
  };

  function error(message = '') {
    $('error').textContent = message;
    $('error').hidden = !message;
  }
  const previews = [];
  let galleryMode = false, activePreview = 0;
  const viewer = $('viewer'), viewerMedia = $('viewerMedia');

  function clearViewerMedia() {
    const video = viewerMedia.querySelector('video');
    if (video) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    viewerMedia.replaceChildren();
  }

  function showPreview(index) {
    if (index < 0 || index >= previews.length) return;
    clearViewerMedia();
    activePreview = index;
    const {name, type, src} = previews[index];
    const video = type.startsWith('video/');
    const media = document.createElement(video ? 'video' : 'img');
    if (video) {
      media.controls = true;
      media.playsInline = true;
      media.setAttribute('aria-label', name);
    } else media.alt = name;
    media.addEventListener('error', () => {
      const message = document.createElement('p');
      message.textContent = 'This browser cannot preview this file format.';
      media.replaceWith(message);
    }, {once:true});
    media.src = src;
    viewerMedia.append(media);
    $('viewerName').textContent = name;
    $('viewerCount').textContent = (index + 1) + ' / ' + previews.length;
    $('previousMedia').disabled = index === 0;
    $('nextMedia').disabled = index === previews.length - 1;
    if (!viewer.open) viewer.showModal();
  }

  $('closeViewer').onclick = () => viewer.close();
  viewer.addEventListener('close', clearViewerMedia);
  $('previousMedia').onclick = () => showPreview(activePreview - 1);
  $('nextMedia').onclick = () => showPreview(activePreview + 1);
  viewer.addEventListener('keydown', e => {
    if (e.target.tagName === 'VIDEO' || !['ArrowLeft','ArrowRight'].includes(e.key)) return;
    e.preventDefault();
    showPreview(activePreview + (e.key === 'ArrowLeft' ? -1 : 1));
  });
  let touchStart;
  viewerMedia.addEventListener('touchstart', e => {
    touchStart = e.target.tagName === 'IMG' && e.touches.length === 1 ? e.touches[0].clientX : null;
  }, {passive:true});
  viewerMedia.addEventListener('touchend', e => {
    if (touchStart == null) return;
    const distance = e.changedTouches[0].clientX - touchStart;
    touchStart = null;
    if (Math.abs(distance) > 65) showPreview(activePreview + (distance < 0 ? 1 : -1));
  }, {passive:true});
  function clearGallery() {
    if (viewer.open) viewer.close();
    clearViewerMedia();
    for (const video of $('galleryGrid').querySelectorAll('video')) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    $('galleryGrid').replaceChildren();
    for (const preview of previews.splice(0)) URL.revokeObjectURL(preview.src);
  }
  function page(id) {
    for (const name of ['editor','processing','done','gallery']) $(name).hidden = name !== id;
    $('modes').hidden = id !== 'editor' && id !== 'gallery';
    error();
  }
  function reveal(show) {
    password.type = repeat.type = show ? 'text' : 'password';
    $('eye').innerHTML = show ? '{{i:hide}}' : '{{i:eye}}';
    $('eye').ariaLabel = show ? 'Hide password' : 'Show password';
  }
  function updatePassword() {
    const entered = encrypt && !!password.value;
    $('copy').hidden = !generated;
    $('hint').hidden = !entered;
    $('confirmBox').hidden = !entered || generated;
    $('savedBox').hidden = !generated;
    $('hint').textContent = generated ? 'Copy this password now. PineLock can’t recover it.'
      : 'Use at least 12 characters. Lost passwords can’t be recovered.';
    $('copy').innerHTML = '{{i:copy}}';
    error();
  }
  function clearSecrets() {
    password.value = repeat.value = '';
    $('saved').checked = generated = false;
    reveal(false);
    updatePassword();
  }
  const totalSize = list => list.reduce((sum, f) => sum + (encrypt ? f.size : Pine.mediaSize(f.size)), 0);
  function renderQueue() {
    const count = files.length, multiple = count > 1;
    const total = totalSize(files);
    $('browse').hidden = count > 0;
    $('selection').hidden = !count;
    $('go').innerHTML = (encrypt ? '{{i:lock}}Encrypt ' : '{{i:unlock}}Decrypt ') +
      (multiple ? count + ' files' : count === 1 ? 'file' : 'files');
    $('queueCount').textContent = count + (multiple ? ' files' : ' file') + ' · ' + format(total);
    $('clear').hidden = !multiple;
    $('batchNote').hidden = !multiple && total <= memoryLimit;
    $('batchNote').textContent = multiple ? 'One password for all files · ZIP download' : 'Save directly to disk.';
    $('queue').replaceChildren();
    files.forEach((file, i) => {
      const row = $('row').content.firstElementChild.cloneNode(true);
      const name = row.querySelector('.filename'), remove = row.querySelector('.remove');
      name.textContent = file.name;
      name.title = file.webkitRelativePath || file.name;
      if (!encrypt) row.querySelector('.kind').innerHTML = '{{i:lock}}';
      row.querySelector('.filesize').textContent = format(file.size);
      remove.setAttribute('aria-label', 'Remove ' + file.name);
      remove.onclick = () => {
        files.splice(i, 1);
        renderQueue();
        if (!files.length) $('browse').focus();
        else $('queue').children[Math.min(i, files.length-1)].querySelector('.remove').focus();
      };
      $('queue').append(row);
    });
    error();
  }
  function checking(active) {
    $('drop').setAttribute('aria-busy', String(active));
    $('view').disabled = $('go').disabled = active || !available;
    $('folder').disabled = $('add').disabled = $('clear').disabled = $('browse').disabled = active;
    for (const button of $('queue').querySelectorAll('button')) button.disabled = active;
  }
  function clearFiles() {
    selectionId++;
    files = [];
    picker.value = '';
    renderQueue();
    checking(false);
  }
  function reset() {
    clearGallery();
    job?.abort();
    job = pending = null;
    if (url) URL.revokeObjectURL(url);
    url = null;
    $('download').removeAttribute('href');
    $('download').download = '';
    $('resultName').textContent = '';
    $('message').textContent = '';
    clearFiles();
    clearSecrets();
    page('editor');
    if (!available) {
      error('Web Crypto is unavailable. Open PineLock over HTTPS in a current browser.');
      $('go').disabled = $('generate').disabled = true;
    }
  }
  function mode(lock, gallery = false) {
    if (encrypt === lock && galleryMode === gallery) return;
    encrypt = lock;
    galleryMode = gallery;
    reset();
    $('encrypt').setAttribute('aria-pressed', String(lock));
    $('decrypt').setAttribute('aria-pressed', String(!lock && !gallery));
    $('galleryMode').setAttribute('aria-pressed', String(gallery));
    $('go').hidden = gallery;
    $('destination').hidden = gallery || !canChooseDirectory;
    $('generate').hidden = !lock;
    $('view').hidden = !gallery;
    password.placeholder = lock ? 'Enter a password' : 'Enter the original password';
    password.autocomplete = lock ? 'new-password' : 'off';
    // A custom extension filter can make files unselectable in iOS Files.
    if (lock) picker.accept = 'image/*,video/*';
    else picker.removeAttribute('accept');
    prompt();
  }
  function prompt() {
    const prefix = matchMedia('(pointer: coarse)').matches ? 'Select ' : 'Drag & drop ';
    $('prompt').textContent = prefix + (encrypt ? 'images or videos' : '.pine files or a PineLock ZIP');
  }
  async function select(input) {
    if (job || $('editor').hidden || $('add').disabled || !input.length) return;
    const id = ++selectionId;
    const incoming = [];
    checking(true);
    try {
      for (const source of input) {
        if (id !== selectionId) return;
        const remaining = Batch.maxFiles - files.length - incoming.length;
        if (remaining <= 0) throw new Pine.FileError('Select up to ' + Batch.maxFiles + ' files at a time.');
        if (!encrypt && /\.zip$/i.test(source.name)) {
          const entries = await Batch.unpack(source, remaining);
          for (const entry of entries) sourceNames.set(entry, source.name);
          incoming.push(...entries);
        } else incoming.push(source);
      }
      const valid = [], problems = [];
      for (const f of incoming) {
        if (id !== selectionId) return;
        try {
          if (encrypt) {
            if (!Pine.typeFor(f.name)) throw new Pine.FileError(/\.(pine|zip)$/i.test(f.name)
              ? 'Choose Decrypt to open encrypted files.' : 'Choose a supported image or video.');
            if (!f.size) throw new Pine.FileError('This file is empty.');
            if (f.size > Pine.maxSize) throw new Pine.FileError(limitText);
          } else await Pine.checkHeader(f);
          valid.push(f);
        } catch (e) {
          if (sourceNames.has(f)) throw new Pine.FileError('This ZIP contains an invalid .pine file. Try another copy.');
          problems.push(f.name + ' — ' + (e instanceof Pine.FileError ? e.message : 'Cannot read this file.'));
        }
      }
      if (id !== selectionId) return;
      const next = files.concat(valid);
      if (totalSize(next) > (canStream ? Pine.maxSize : memoryLimit)) throw new Pine.FileError(limitText);
      files = next;
      renderQueue();
      if (problems.length) error('Skipped ' + problems.length + ' · ' + problems[0]);
      else if (valid.length) $('queue').scrollTop = $('queue').scrollHeight;
    } catch (e) {
      if (id === selectionId) error(e instanceof Pine.FileError ? e.message : 'Cannot read these files. Download a local copy first.');
    } finally {
      if (id === selectionId) checking(false);
    }
  }
  $('encrypt').onclick = () => mode(true);
  $('decrypt').onclick = () => mode(false);
  $('galleryMode').onclick = () => mode(false, true);
  $('browse').onclick = () => picker.click();
  $('add').onclick = () => picker.click();
  $('clear').onclick = () => { clearFiles(); $('browse').focus(); };
  picker.onchange = () => { if (picker.files.length) select(Array.from(picker.files)); picker.value = ''; };
  for (const event of ['dragover','drop']) document.addEventListener(event, e => e.preventDefault());
  $('drop').ondragover = () => $('drop').classList.add('dragging');
  $('drop').ondragleave = e => {
    if (!$('drop').contains(e.relatedTarget)) $('drop').classList.remove('dragging');
  };
  $('drop').ondrop = e => {
    $('drop').classList.remove('dragging');
    select(Array.from(e.dataTransfer.files));
  };
  $('eye').onclick = () => reveal(password.type === 'password');
  password.oninput = () => {
    if (generated || !password.value) repeat.value = '';
    generated = $('saved').checked = false;
    updatePassword();
  };
  repeat.oninput = () => error();
  $('saved').onchange = () => error();
  $('generate').onclick = () => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    password.value = Array.from(Pine.random(24), n => alphabet[n % 64]).join('');
    repeat.value = '';
    generated = true;
    $('saved').checked = false;
    reveal(true);
    updatePassword();
  };
  $('copy').onclick = async () => {
    const original = password.value;
    try {
      await navigator.clipboard.writeText(original);
      if (password.value !== original) return;
      $('copy').innerHTML = '{{i:check}}';
      $('hint').textContent = 'Copied. Save it in a password manager before continuing.';
    } catch {
      if (password.value !== original) return;
      reveal(true);
      password.select();
      $('hint').textContent = 'Use your device’s Copy command to save the selected password.';
    }
  };

  function busy(text, detail, choose = false) {
    page('processing');
    $('state').textContent = text;
    $('message').textContent = detail;
    $('choose').hidden = !choose;
    $('progress').hidden = choose;
    $('progress').removeAttribute('value');
    $('cancel').disabled = false;
  }
  function finish(task, blob, savedFolder) {
    $('message').textContent = '';
    clearSecrets();
    clearFiles();
    job = pending = null;
    $('download').hidden = !blob;
    if (blob) {
      url = URL.createObjectURL(blob);
      $('download').href = url;
      $('download').download = task.name;
    }
    $('download').innerHTML = '{{i:download}}' + (task.count ? 'Download ZIP' : 'Download file');
    $('outcome').textContent = (task.count ? task.count + ' files' : 'File') +
      (encrypt ? ' encrypted' : ' decrypted');
    $('resultName').textContent = task.name;
    if (!task.count) $('advice').textContent = (blob ? 'Download your ' + (encrypt ? 'encrypted copy. ' : 'restored file. ') : 'Saved to disk. ') +
      (encrypt ? 'Keep your password safe. Your original file is unchanged.' : 'This copy is unencrypted. Store it somewhere private.');
    else $('advice').textContent = (blob ? 'Download the ZIP. ' : 'ZIP saved to disk. ') +
      (encrypt ? 'Keep your password safe. You can decrypt this ZIP directly in PineLock or extract individual .pine files.'
               : 'Extract it to view your files. This ZIP contains unencrypted media.');
    if (savedFolder) $('advice').textContent = 'Saved in ' + savedFolder + '. ' + $('advice').textContent.replace(/^(Saved to disk|ZIP saved to disk)\. /, '');
    page('done');
    $('outcome').focus();
  }
  function fail(e, controller) {
    if (job !== controller) return;
    job = pending = null;
    $('message').textContent = '';
    page('editor');
    if (Number.isInteger(e.index)) {
      const row = $('queue').children[e.index];
      row.classList.add('invalid');
      row.scrollIntoView({block:'nearest'});
    }
    if (e.name !== 'AbortError') {
      error(e instanceof Pine.FileError ? e.message :
        'Couldn’t process this file. Check available space, file access and browser permissions, then try again.');
    }
  }
  async function run(task, controller, handle, folder) {
    const {signal} = controller;
    busy(encrypt ? 'Encrypting…' : 'Decrypting…', 'Keep this page open.');
    const parts = [];
    let stream, committed = false;
    try {
      if (folder) handle = await newOutput(folder, task.name);
      signal.throwIfAborted();
      if (handle) stream = await handle.createWritable();
      signal.throwIfAborted();
      await task.run(data => {
        if (stream) return stream.write(data);
        parts.push(new Blob([data]));
      }, fraction => {
        if (!signal.aborted) $('progress').value = fraction;
      });
      signal.throwIfAborted();
      if (stream) {
        $('cancel').disabled = true;
        $('message').textContent = 'Saving your file…';
        await stream.close();
        committed = true;
      }
      signal.throwIfAborted();
      finish(handle ? {...task, name:handle.name} : task, stream ? null : new Blob(parts, {type:task.type}), folder?.name);
    } catch (e) {
      if (stream && !committed) await stream.abort().catch(() => {});
      if (folder && handle && !committed) await folder.removeEntry(handle.name).catch(() => {});
      fail(e, controller);
    }
  }
  $('choose').onclick = async () => {
    const controller = job, task = pending;
    try {
      const handle = await window.showSaveFilePicker({suggestedName:task.name});
      if (job !== controller) return;
      if (files.some(f => (sourceNames.get(f) || f.name).toLowerCase() === handle.name.toLowerCase()) || !handle.name.toLowerCase().endsWith('.' + task.name.split('.').pop().toLowerCase())) {
        return error('Choose a new filename and keep the suggested extension.');
      }
      await run(task, controller, handle);
    } catch (e) {
      if (e.name !== 'AbortError') fail(e, controller);
    }
  };
  async function openGallery(controller) {
    const {signal} = controller;
    const selection = files.slice();
    const items = [];
    busy('Unlocking gallery…', 'Keep this page open.');
    try {
      for (const [index, file] of selection.entries()) {
        signal.throwIfAborted();
        $('message').textContent = 'Opening ' + (index + 1) + ' of ' + selection.length;
        try {
          const task = await Pine.prepare(file, password.value, false, signal);
          const chunks = [];
          await task.run(bytes => chunks.push(new Blob([bytes])), fraction => {
            if (!signal.aborted) $('progress').value = (index + fraction) / selection.length;
          });
          items.push({name:task.name, type:task.type, blob:new Blob(chunks, {type:task.type})});
        } catch (e) {
          if (e instanceof Pine.FileError) e.index = index;
          throw e;
        }
      }
      signal.throwIfAborted();
      for (const item of items) {
        const figure = document.createElement('figure');
        const caption = document.createElement('span');
        caption.textContent = item.name;
        const video = item.type.startsWith('video/');
        const media = document.createElement(video ? 'video' : 'img');
        const src = URL.createObjectURL(item.blob);
        const index = previews.length;
        previews.push({name:item.name, type:item.type, src});
        if (video) {
          media.playsInline = true;
          media.preload = 'metadata';
          media.setAttribute('aria-label', item.name);
        } else {
          media.alt = item.name;
          media.loading = 'lazy';
        }
        media.addEventListener('error', () => {
          const note = document.createElement('p');
          note.textContent = 'This browser cannot preview this file format.';
          media.replaceWith(note);
        }, {once:true});
        media.src = src;
        const open = document.createElement('button');
        open.className = 'mediaTile';
        open.setAttribute('aria-label', 'Open ' + item.name);
        open.onclick = () => showPreview(index);
        open.append(media, caption);
        if (video) {
          const play = document.createElement('span');
          play.className = 'playMark';
          play.textContent = '▶';
          play.setAttribute('aria-hidden', 'true');
          open.append(play);
        }
        figure.append(open);
        $('galleryGrid').append(figure);
      }
      job = null;
      clearSecrets();
      page('gallery');
      $('galleryTitle').focus();
    } catch (e) {
      if (job === controller) clearGallery();
      fail(e, controller);
    }
  }
  $('lockGallery').onclick = () => {
    clearGallery();
    page('editor');
    password.focus();
  };
  $('form').onsubmit = async e => {
    e.preventDefault();
    if (job || !available || $('go').disabled) return;
    if (!files.length) return error(encrypt ? 'Choose images or videos first.' : 'Choose .pine files or a PineLock ZIP first.');
    if (!password.value || (encrypt && Array.from(password.value).length < 12)) {
      password.focus();
      return error(encrypt ? 'Use a password with at least 12 characters.' : 'Enter the password used to encrypt this file.');
    }
    if (generated && !$('saved').checked) return error('Save your generated password and check the box to continue.');
    if (encrypt && !generated && password.value !== repeat.value) {
      repeat.focus();
      return error('Passwords don’t match. Enter the same password twice.');
    }
    const viewing = galleryMode;
    if (viewing && (totalSize(files) > memoryLimit || files.length > 50)) {
      return error('Open up to 50 files and 256 MB of media at a time in the gallery.');
    }
    for (const row of $('queue').children) row.classList.remove('invalid');
    reveal(false);
    const controller = job = new AbortController();
    if (viewing) return openGallery(controller);
    const folder = destination;
    busy(encrypt ? 'Preparing encryption…' : 'Checking password…', 'Keep this page open.');
    try {
      if (folder && await folder.requestPermission(readWrite) !== 'granted') {
        throw new Pine.FileError('Allow access to the save folder, choose another folder, or select Use downloads.');
      }
      controller.signal.throwIfAborted();
      const task = files.length === 1
        ? await Pine.prepare(files[0], password.value, encrypt, controller.signal)
        : Batch.prepare(files.slice(), password.value, encrypt, controller.signal, i => {
            $('state').textContent = (encrypt ? 'Encrypting ' : 'Decrypting ') + (i+1) + ' of ' + files.length;
            $('message').textContent = files[i].name;
          });
      controller.signal.throwIfAborted();
      if (folder) await run(task, controller, null, folder);
      else if (task.size > memoryLimit) {
        if (!canStream) throw new Pine.FileError(limitText);
        pending = task;
        busy(task.count ? 'Save ZIP to disk' : 'Save a large file', 'Choose a new file to write directly to disk. Keep the suggested extension.', true);
      } else await run(task, controller);
    } catch (e) { fail(e, controller); }
  };
  $('cancel').onclick = () => {
    job?.abort();
    job = pending = null;
    $('message').textContent = '';
    page('editor');
  };
  $('again').onclick = () => { reset(); $('browse').focus(); };
  $('theme').onclick = () => {
    const dark = document.documentElement.classList.toggle('dark');
    $('theme').innerHTML = dark ? '{{i:sun}}' : '{{i:moon}}';
    $('theme').ariaLabel = dark ? 'Switch to light mode' : 'Switch to dark mode';
  };
  $('help').onclick = () => $('guide').showModal();
  $('close').onclick = () => $('guide').close();
  $('guide').onclick = e => {
    const box = $('guide').getBoundingClientRect();
    if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) $('guide').close();
  };
  window.addEventListener('pagehide', reset);
  prompt();
  reset();
})();
