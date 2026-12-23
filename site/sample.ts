import '../views/countdown.js';
import '../views/ticket.js';
import { readSampleExpiry } from './sample-link.ts';

type DropPage = { startTicket: (expiresAt: number) => void };

const { startTicket } = (window as unknown as { Drop: DropPage }).Drop;

startTicket(readSampleExpiry(location.hash, Date.now()));
