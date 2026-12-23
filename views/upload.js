(function () {
  const root = document.querySelector('[data-drop-root]');
  if (!root || !window.Drop) return;

  const find = selector => root.querySelector(selector);
  const card = find('[data-upload-card]');
  const filePicker = find('[data-file-input]');
  const folderPicker = find('[data-folder-input]');
  const chooseFiles = find('[data-choose-files]');
  const chooseFolder = find('[data-choose-folder]');
  const sentList = find('[data-sent-list]');
  const expiresAt = Date.parse(root.dataset.expiresAt);
  let isClosed = false;
  let queue = Promise.resolve();

  const formatBytes = (bytes) => {
    const units = ['Bytes', 'KB', 'MB', 'GB'];
    const unit = bytes > 0 ? Math.min(Math.floor(Math.log2(bytes) / 10), 3) : 0;
    return `${Number.parseFloat((bytes / 1024 ** unit).toFixed(2))} ${units[unit]}`;
  };

  const fileUpload = file => ({ name: file.name, entries: [{ file, path: file.name }] });

  const folderUpload = (name, entries) => ({ name, isFolder: true, entries });

  const addRow = ({ name, isFolder, entries }) => {
    const row = find('[data-sent-row]').content.firstElementChild.cloneNode(true);
    const icon = row.querySelector('.ticket-icon');
    const extension = isFolder ? 'TAR' : (name.match(/\.([a-z0-9]{1,4})$/i)?.[1] ?? 'file').toUpperCase();
    icon.dataset.extension = extension;
    icon.textContent = extension;
    if (!isFolder && entries[0].file.type.startsWith('image/')) {
      const preview = new Image();
      preview.alt = '';
      preview.onload = () => {
        URL.revokeObjectURL(preview.src);
        icon.replaceChildren(preview);
      };
      preview.onerror = () => URL.revokeObjectURL(preview.src);
      preview.src = URL.createObjectURL(entries[0].file);
    }
    row.querySelector('.sent-name').textContent = name;
    row.querySelector('.sent-status').textContent = 'Waiting';
    sentList.append(row);
    return row;
  };

  const failureText = (status) => {
    if (status === 413) return 'Not sent. It is larger than this computer accepts.';
    return isClosed ? 'Not sent. The timer ran out.' : 'Not sent. Try again.';
  };

  const send = (upload, row) => new Promise((resolve) => {
    const status = row.querySelector('.sent-status');
    const bar = row.querySelector('.sent-bar');
    const form = new FormData();
    upload.entries.forEach(({ file, path }) => form.append('file', file, path));
    if (upload.isFolder) form.set('directoryName', upload.name);

    const fail = (code) => {
      row.classList.add('is-failed');
      status.textContent = failureText(code);
      resolve();
    };

    const request = new XMLHttpRequest();
    request.open('POST', '/_/upload');
    request.responseType = 'json';
    status.textContent = 'Sending';
    request.upload.onprogress = ({ loaded, total }) => {
      if (total) bar.style.transform = `scaleX(${loaded / total})`;
    };
    request.onerror = () => fail(0);
    request.onload = () => {
      if (request.status !== 200 || !request.response?.path) {
        fail(request.status);
        return;
      }
      const link = row.querySelector('a');
      link.href = `${request.response.path}?download=1`;
      link.setAttribute('aria-label', `Download ${request.response.fileName}`);
      link.hidden = false;
      row.classList.add('is-sent');
      row.querySelector('.sent-name').textContent = request.response.fileName;
      status.textContent = `Sent, ${formatBytes(request.response.fileSize)}`;
      resolve();
    };
    request.send(form);
  });

  const sendAll = (uploads) => {
    uploads.filter(({ entries }) => entries.length > 0).forEach((upload) => {
      const row = addRow(upload);
      queue = queue.then(() => send(upload, row));
    });
  };

  const readAllChildren = async (directory) => {
    const reader = directory.createReader();
    const children = [];
    for (;;) {
      const batch = await new Promise((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      if (batch.length === 0) return children;
      children.push(...batch);
    }
  };

  const collectEntries = async (entry) => {
    if (entry.isFile) {
      const file = await new Promise((resolve, reject) => {
        entry.file(resolve, reject);
      });
      return [{ file, path: entry.fullPath.slice(1) }];
    }
    const nested = await Promise.all((await readAllChildren(entry)).map(collectEntries));
    return nested.flat();
  };

  const readDroppedItem = async ({ entry, file }) => {
    if (entry?.isDirectory) return folderUpload(entry.name, await collectEntries(entry));
    return fileUpload(file);
  };

  const acceptDrop = async (transfer) => {
    const dropped = [...transfer.items]
      .filter(item => item.kind === 'file')
      .map(item => ({ entry: item.webkitGetAsEntry?.(), file: item.getAsFile() }));
    sendAll(await Promise.all(dropped.map(readDroppedItem)));
  };

  const highlight = isOver => card.classList.toggle('is-drag-over', isOver && !isClosed);

  window.addEventListener('dragover', (event) => {
    event.preventDefault();
    highlight(true);
  });
  window.addEventListener('dragleave', (event) => {
    if (!event.relatedTarget) highlight(false);
  });
  window.addEventListener('drop', (event) => {
    event.preventDefault();
    highlight(false);
    if (!isClosed && event.dataTransfer) acceptDrop(event.dataTransfer);
  });

  chooseFiles.addEventListener('click', () => filePicker.click());
  chooseFolder.addEventListener('click', () => folderPicker.click());

  filePicker.addEventListener('change', () => {
    sendAll([...filePicker.files].map(fileUpload));
    filePicker.value = '';
  });

  folderPicker.addEventListener('change', () => {
    const entries = [...folderPicker.files].map(file => ({
      file,
      path: file.webkitRelativePath || file.name,
    }));
    if (entries.length > 0) sendAll([folderUpload(entries[0].path.split('/')[0], entries)]);
    folderPicker.value = '';
  });

  find('[data-host]').textContent = location.hostname;
  find('[data-deadline]').textContent = new Date(expiresAt).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  find('[data-deadline-row]').hidden = false;
  window.Drop.startCountdown({
    expiresAt,
    countdownEl: find('[data-countdown]'),
    hintEl: find('[data-hint]'),
    onExpire: () => {
      isClosed = true;
      card.classList.add('is-expired');
      chooseFiles.hidden = true;
      chooseFolder.hidden = true;
      find('[data-after]').replaceChildren(find('[data-expired]').content.cloneNode(true));
    },
  });
}());
