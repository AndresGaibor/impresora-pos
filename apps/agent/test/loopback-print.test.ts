import { expect, test } from 'bun:test';
import { createServer, type Socket } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ImpresoraPosClient, memoryTokenStore } from '../../../packages/web-client/src';
import { encodeEscPos, resolveLayout } from '@impresora-pos/renderer';
import { BUILTIN_TEMPLATES } from '@impresora-pos/templates';
import type { PrinterProfile } from '@impresora-pos/printer-core';
import { openDatabase, migrate, JobMetadataRepository, PairingMetadataRepository, PrinterProfileRepository } from '../src/db/database';
import { startServer } from '../src/http/server';
import { hashToken } from '../src/http/pairing';

const origin = 'https://erp-pos.test.invalid';
const receiptOrigin = 'https://receipt-pos.test.invalid';

test('real HTTP client, pairing and TCP capture preserve 58/80mm diagnostics and deduplicate jobs', async () => {
  const root = mkdtempSync(join(tmpdir(), 'impresora-loopback-'));
  const db = openDatabase(':memory:');
  migrate(db);
  const pairings = new PairingMetadataRepository(db);
  const profiles = new PrinterProfileRepository(db);
  const jobs = new JobMetadataRepository(db);
  const received: Buffer[] = [];
  const sockets = new Set<Socket>();
  const receiver = createServer(socket => {
    sockets.add(socket);
    const chunks: Buffer[] = [];
    socket.on('data', chunk => chunks.push(Buffer.from(chunk)));
    socket.on('end', () => { if (chunks.length) received.push(Buffer.concat(chunks)); });
    socket.on('close', () => sockets.delete(socket));
  });
  let agent: Awaited<ReturnType<typeof startServer>> | undefined;
  try {
    await new Promise<void>(resolve => receiver.listen(0, '127.0.0.1', resolve));
    const port = (receiver.address() as { port: number }).port;
    for (const width of [58, 80] as const) {
      profiles.save({ id: `p${width}`, name: `Emulator ${width}`, connection: { type: 'network', host: '127.0.0.1', port }, paperWidthMm: width, profileData: { cut: true } });
    }
    agent = await startServer({ hostname: '127.0.0.1', port: 0, allowEphemeralPort: true, db, pairingRepo: pairings, approvedOrigins: [origin, receiptOrigin], adminCredentialPath: join(root, 'admin.token') });
    const store = memoryTokenStore();
    const baseUrl = `http://127.0.0.1:${agent.port}`;
    const client = new ImpresoraPosClient({ origin, baseUrl, tokenStore: store });
    const code = crypto.randomUUID();
    agent.pairingService.registerPairingCode(code, origin);
    await client.pair(code);
    const waitFor = async (n: number) => {
      for (let i = 0; i < 100 && received.length < n; i++) await Bun.sleep(10);
      expect(received.length).toBe(n);
    };
    const data = { title: 'PRUEBA NO FISCAL', lines: [] };
    for (const width of [58, 80] as const) {
      const job = { schemaVersion: 1 as const, jobId: `qa-${width}`, type: 'test' as const, templateId: 'printer-diagnostic-v1', printerProfileId: `p${width}`, data, actions: { cut: false } };
      const results = await Promise.all([client.print(job), client.print(job), client.print(job)]);
      expect(results.every(r => (r as { state: string }).state === 'SENT')).toBe(true);
      const n = width === 58 ? 1 : 2;
      await waitFor(n);
      const profile: PrinterProfile = { id: `p${width}`, name: `Emulator ${width}`, transport: 'network', device: { kind: 'network', host: '127.0.0.1', port }, language: 'esc-pos', paperWidthMm: width, columns: width === 58 ? 32 : 48, codepageMapping: 'epson', cut: true, drawer: false };
      const expected = encodeEscPos(resolveLayout(BUILTIN_TEMPLATES['printer-diagnostic-v1']!, data, profile), profile, { cut: false, openDrawer: false });
      expect(received[n - 1]).toEqual(Buffer.from(expected));
      expect(received[n - 1]!.includes(Buffer.from([0xa0]))).toBe(true);
      expect(received[n - 1]!.includes(Buffer.from([0xa4]))).toBe(true);
      expect(received[n - 1]!.includes(Buffer.from([0x1d, 0x28, 0x6b]))).toBe(true); // QR
    }
    const reprint = { schemaVersion: 1 as const, jobId: 'qa-reprint', type: 'test' as const, templateId: 'printer-diagnostic-v1', printerProfileId: 'p80', data, reprintOf: 'qa-80', actions: { cut: true } };
    expect(await client.print(reprint)).toMatchObject({ state: 'SENT' });
    await waitFor(3);
    expect(jobs.find('qa-reprint')?.reprintOf).toBe('qa-80');
    expect(received[2]!.includes(Buffer.from([0x1d, 0x56]))).toBe(true); // cut
    jobs.markUnknown('qa-reprint');
    expect(await client.print(reprint)).toMatchObject({ state: 'UNKNOWN' });
    const receiptClient = new ImpresoraPosClient({ origin: receiptOrigin, baseUrl });
    const receiptCode = crypto.randomUUID();
    agent.pairingService.registerPairingCode(receiptCode, receiptOrigin);
    await receiptClient.pair(receiptCode);
    // A confirmed sale summary is explicitly non-fiscal; assert real bytes, not
    // just a successful transport response. Never print fiscal credentials.
    for (const width of [58, 80] as const) {
      const receipt = {
        schemaVersion: 1 as const, jobId: `receipt:qa:${width}:original`, type: 'receipt' as const,
        templateId: 'pos-confirmacion-no-fiscal-v1', printerProfileId: `p${width}`,
        data: { title: 'REF QA-0001', lines: [{ description: 'Producto QA', amount: '12.50' }], total: '12.50', currency: 'USD' },
        actions: { openDrawer: false, cut: false },
      };
      expect(await receiptClient.print(receipt)).toMatchObject({ state: 'SENT' });
      expect(await receiptClient.print(receipt)).toMatchObject({ state: 'SENT' });
      expect(await receiptClient.getJob(receipt.jobId)).toMatchObject({ jobId: receipt.jobId, state: 'SENT' });
      const n = width === 58 ? 4 : 5;
      await waitFor(n);
      const b = received[n - 1]!;
      expect(b.includes(Buffer.from('NO ES FACTURA NI RIDE'))).toBe(true);
      expect(b.includes(Buffer.from('REF QA-0001'))).toBe(true);
      expect(b.includes(Buffer.from('Producto QA'))).toBe(true);
      expect(b.includes(Buffer.from('TOTAL: USD 12.50'))).toBe(true);
      expect(b.includes(Buffer.from([0x1d, 0x56]))).toBe(false);
    }
    const wrong = new ImpresoraPosClient({ origin: 'https://otro.test.invalid', baseUrl, tokenStore: store });
    await expect(wrong.print({ ...reprint, jobId: 'qa-forbidden' })).rejects.toBeDefined();
    pairings.revoke(hashToken(store.get()!));
    await expect(client.print({ ...reprint, jobId: 'qa-revoked' })).rejects.toMatchObject({ code: 'PAIRING_REQUIRED' });
    await Bun.sleep(30);
    expect(received.length).toBe(5);
    expect(jobs.find('qa-forbidden')).toBeNull();
    expect(jobs.find('qa-revoked')).toBeNull();
  } finally {
    agent?.server.stop(true);
    for (const socket of sockets) socket.destroy();
    await new Promise<void>(resolve => receiver.close(() => resolve()));
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
}, { timeout: 30000 });
