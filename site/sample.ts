import '../src/views/countdown.js';
import '../src/views/ticket.js';
import { readSampleExpiry } from './sample-link.ts';

type DropPage = { startTicket: (expiresAt: number) => void };

const { startTicket } = (window as unknown as { Drop: DropPage }).Drop;

startTicket(readSampleExpiry(location.hash, Date.now()));
