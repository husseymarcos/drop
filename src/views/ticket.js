(function () {
  const ticket = document.querySelector('[data-ticket]');
  if (!ticket || !window.Drop) return;

  const find = selector => ticket.querySelector(selector);
  const stub = find('[data-stub]');
  const after = find('[data-after]');
  const show = name => after.replaceChildren(find(`template[${name}]`).content.cloneNode(true));

  const tear = () => {
    if (ticket.classList.contains('is-torn')) return;
    ticket.classList.add('is-torn');
    show('data-started');
    after.querySelector('[data-again]').focus({ preventScroll: true });
    stub.tabIndex = -1;
  };

  const expire = () => {
    ticket.classList.add('is-expired');
    stub.hidden = true;
    show('data-expired');
  };

  const startTicket = (expiresAt) => {
    if (Number.isNaN(expiresAt)) return;
    find('[data-deadline]').textContent = new Date(expiresAt).toLocaleTimeString([], {
      hour: 'numeric',
      minute: '2-digit',
    });
    find('[data-deadline-row]').hidden = false;
    stub.addEventListener('click', tear);
    window.Drop.startCountdown({
      expiresAt,
      countdownEl: find('[data-countdown]'),
      hintEl: find('[data-hint]'),
      onExpire: expire,
    });
  };

  window.Drop.startTicket = startTicket;
  if (!ticket.dataset.expiresAt) return;
  find('[data-host]').textContent = location.hostname;
  startTicket(Date.parse(ticket.dataset.expiresAt));
}());
