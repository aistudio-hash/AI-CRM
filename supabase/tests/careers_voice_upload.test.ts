import assert from 'node:assert/strict';
import http from 'node:http';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AddressInfo } from 'node:net';

// Voice test for telecalling: the recording counts only after the server has checked the stored file (a real WAV of the reserved size) and sealed a
// copy; a wrong file never reaches the privileged completion; the candidate's answer never carries the storage path.
const id = '11111111-1111-4111-8111-111111111111';
const wav = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x24, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.alloc(40, 1)]);
const test = { id, applicationId: '33333333-3333-4333-8333-333333333333', vacancy: 'Telecaller', prompt: 'Please introduce yourself.', status: 'REQUESTED', maxSeconds: 60, maxBytes: 3145728, requestedAt: '2026-12-22T10:00:00Z', submittedAt: null };
let reserved: { provider: string; bucket: string; path: string | null; size: number | null } = { provider: 'SUPABASE', bucket: 'career-resumes', path: null, size: null };
let status = 'REQUESTED';
let completed = 0; let stored: Uint8Array | null = null; const removed: string[] = [];
const server = http.createServer(async (req, res) => {
  const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const body = JSON.parse(Buffer.concat(chunks).toString());
  assert.equal(req.url, '/rest/v1/rpc/career_voice_test_verified');
  assert.equal(req.headers.authorization, 'Bearer local-test-service-key');
  assert.equal(body.p_id, id); assert.equal(body.p_size, wav.length); assert.match(body.p_path, /^candidate\/voice\/sealed\/[0-9a-f-]+\.wav$/);
  completed++; status = 'SUBMITTED';
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id, status: 'SUBMITTED', path: body.p_path }));
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
process.env.SUPABASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
process.env.SUPABASE_ANON_KEY = 'local-test-anon-key'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'local-test-service-key';
try {
  const { CareerRepository } = await import('../../server/repositories/CareerRepository');
  const { CareerService } = await import('../../server/services/CareerService');
  const { StorageRepository } = await import('../../server/repositories/StorageRepository');
  const caller = { rpc: async (name: string, args: { p_id: string; p_data: { action: string; size_bytes?: number; storage_provider?: string } }) => {
    assert.equal(name, 'career_voice_test');
    if (args.p_id !== id) return { data: null, error: { code: 'P0001', message: 'NOT_FOUND: Voice test not found.' } };
    if (args.p_data.action === 'BEGIN') reserved = { provider: args.p_data.storage_provider!, bucket: 'career-resumes', path: `candidate/voice/upload-${args.p_data.size_bytes}.wav`, size: args.p_data.size_bytes! };
    return { data: { ...test, status, upload: reserved }, error: null };
  } } as unknown as SupabaseClient;
  const storage = new StorageRepository();
  const driver = storage.active();
  driver.createUploadTarget = async (_bucket: string, path: string) => ({ provider: driver.provider, token: 'upload-token-for-' + path });
  storage.inspectFile = async () => ({ exists: true, size: wav.length, matches: true, etag: 'fixture', contentType: 'audio/wav' });
  storage.readStored = async () => wav;
  storage.driver(driver.provider).put = async (_bucket, _path, body) => { stored = body; };
  storage.remove = async (_bucket, paths) => { removed.push(...paths); return true; };
  const service = new CareerService(new CareerRepository(caller), storage);

  await assert.rejects(service.beginVoiceUpload(id, { size_bytes: 3145729 }), /./, 'more than 3 MB is refused before the database is asked');
  await assert.rejects(service.beginVoiceUpload('22222222-2222-4222-8222-222222222222', { size_bytes: wav.length }), /Voice test not found/);
  await assert.rejects(service.completeVoiceUpload(id), /Record your voice sample first/, 'nothing reserved: nothing to complete');
  assert.equal(completed, 0);

  const first = await service.beginVoiceUpload(id, { size_bytes: 10 });
  assert.equal(first.path, 'candidate/voice/upload-10.wav'); assert.equal(first.token, 'upload-token-for-candidate/voice/upload-10.wav');
  assert.ok(!('upload' in first.test), 'the candidate-facing test carries no storage details');
  await service.beginVoiceUpload(id, { size_bytes: wav.length });
  assert.deepEqual(removed, ['candidate/voice/upload-10.wav'], 'a recording reserved earlier and never finished is removed');

  storage.inspectFile = async () => ({ exists: true, size: wav.length, matches: false, etag: null, contentType: 'text/plain' });
  await assert.rejects(service.completeVoiceUpload(id), /not a valid audio file/);
  assert.equal(completed, 0, 'a file that is not a WAV never reaches privileged completion');
  storage.inspectFile = async () => ({ exists: true, size: wav.length, matches: true, etag: 'fixture', contentType: 'audio/wav' });
  storage.readStored = async () => Buffer.from('%PDF-1.4 not audio, same length as the wav fixture..........').subarray(0, wav.length);
  await assert.rejects(service.completeVoiceUpload(id), /changed during upload/);
  assert.equal(completed, 0);

  storage.readStored = async () => wav;
  const done = await service.completeVoiceUpload(id);
  assert.equal(done.status, 'SUBMITTED'); assert.equal(completed, 1); assert.deepEqual(stored, wav);
  assert.ok(!('upload' in done), 'the answer to the candidate carries no storage details');
  assert.ok(removed.includes(`candidate/voice/upload-${wav.length}.wav`), 'the unsealed upload is removed once the sealed copy is recorded');
  const again = await service.completeVoiceUpload(id);
  assert.equal(again.status, 'SUBMITTED'); assert.equal(completed, 1, 'completing twice does not seal or record again');
  console.log('Voice test upload: ownership, WAV verification, sealing and service-only completion checks passed');
} finally { await new Promise<void>(resolve => server.close(() => resolve())); }
