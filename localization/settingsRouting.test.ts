import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as host from '@/st/context';
import type { STContext, STMessage } from '@/st/context';
import { apiSettings, type ApiChannel } from '@/api/settings';
import { fetchModels, requestCompletion, testChannel } from '@/api/client';
import { batchBackfill, checkResummary, regenerateFloor, summarizeFloor, summarizeSelected } from '@/memory/engine';
import { createEmptyMemory } from '@/memory/types';
import { memory } from '@/memory/store';
import { embedTexts, rerankDocuments } from '@/memory/vector/embed';
import { rewriteQuery } from '@/memory/vector/rewrite';

const channels: ApiChannel[] = [
  { id: 'leaf', name: 'Leaf', model: 'fixture/summary', url: 'https://utility.invalid/api/v1', key: 'synthetic-key',
    temperature: 0.3, maxTokens: 321, timeoutSec: 5, stream: false, excludeParams: [], reasoningEffort: '' },
  { id: 'compress', name: 'Compress', model: 'fixture/compression', url: 'https://compression.invalid/compat', key: 'synthetic-key',
    temperature: 0.7, maxTokens: 987, timeoutSec: 5, stream: false, excludeParams: ['frequency_penalty'], reasoningEffort: 'max' },
];
const vectors = {
  enabled: true,
  embedding: { model: 'fixture/embedding', url: 'https://vector.invalid/api/v1', key: 'fixture-vector', timeoutSec: 2, retries: 0 },
  queryRewrite: { model: 'fixture/rewrite', url: 'https://rewrite.invalid/api/v1', key: 'fixture-rewrite', timeoutSec: 2, retries: 2 },
  rerank: { model: 'fixture/rerank', url: 'https://rank.invalid/api/v1', key: 'fixture-rank', timeoutSec: 2, retries: 0 },
  queryRewriteMaxTokens: 4321,
};
const syntheticSummary = JSON.stringify({ summary: 'The player found the letter.' });
const completions = (content = syntheticSummary) => Response.json({ choices: [{ message: { content } }] });
const chat: STMessage[] = [];
const generateRaw = vi.fn();
let fetchMock = vi.fn<typeof fetch>();

function addReply(leaf = false) {
  const id = 'leaf-' + chat.length;
  chat.push({ name: 'Character', mes: 'The player found the letter.', is_user: false, is_system: false,
    extra: leaf ? { bbs_leaf: { id, text: 'The player found the letter.', delta: {}, swipe: 0, createdAt: chat.length, v: 1 } } : {} });
}
function lastCall(): [string, RequestInit, Record<string, unknown>] {
  const [url, init] = fetchMock.mock.lastCall!;
  return [String(url), init!, JSON.parse(String(init?.body))];
}
beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(memory, createEmptyMemory());
  Object.assign(apiSettings, { enabled: true, autoSummaryEnabled: true, summaryOnlyMode: true, excludedChars: [], summaryMaxRetries: 0,
    channels: structuredClone(channels), assignments: { summary: 'leaf', resummary: 'compress' },
    leafBatchThreshold: 0, resummaryThreshold: 0, higherResummaryThreshold: 0 });
  Object.assign(apiSettings.vector, structuredClone(vectors));
  chat.splice(0);
  generateRaw.mockReset().mockResolvedValue(syntheticSummary);
  vi.spyOn(host, 'getContext').mockReturnValue({ chat, name1: 'Player', name2: 'Character',
    chatMetadata: {}, getCurrentChatId: () => 'routing-fixture',
    generateRaw, getRequestHeaders: () => ({ 'Content-Type': 'application/json' }),
  } as unknown as STContext);
  vi.spyOn(host, 'getCheckWorldInfo').mockResolvedValue(null);
  fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => completions());
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['single', 'regenerate', 'batch', 'rebuild'])('routes %s through the summary channel', async job => {
  addReply(job === 'regenerate' || job === 'rebuild');
  if (job === 'single') await summarizeFloor(0);
  if (job === 'regenerate') expect(await regenerateFloor(0)).toBe(true);
  if (job === 'batch' || job === 'rebuild') expect(await batchBackfill({ rebuild: job === 'rebuild' })).toMatchObject({ done: 1 });
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(generateRaw).not.toHaveBeenCalled();
  const [url, , body] = lastCall();
  expect(url).toBe('/api/backends/chat-completions/generate');
  expect(body).toMatchObject({ model: 'fixture/summary', chat_completion_source: 'openai',
    max_tokens: 321, temperature: 0.3, stream: false, reverse_proxy: 'https://utility.invalid/api/v1' });
});

it.each(['automatic', 'manual'])('routes %s compression through its own channel', async mode => {
  addReply(true);
  addReply(true);
  apiSettings.leafBatchThreshold = 2;
  apiSettings.leafKeepRecent = 0;
  if (mode === 'automatic') expect(await checkResummary()).toBe(1);
  else expect(await summarizeSelected(['leaf-0', 'leaf-1'])).toMatchObject({ made: 1 });
  expect(fetchMock).toHaveBeenCalledOnce();
  const [url, , body] = lastCall();
  expect(url).toBe('/api/backends/chat-completions/generate');
  expect(body).toMatchObject({ model: 'fixture/compression', chat_completion_source: 'custom',
    custom_url: 'https://compression.invalid/compat', custom_include_body: '{"reasoning_effort":"max"}', max_tokens: 987 });
  expect(body).not.toHaveProperty('frequency_penalty');
});

it('passes Follow Main API to generateRaw with the forced output cap', async () => {
  apiSettings.assignments.summary = '';
  apiSettings.assignments.resummary = '';
  addReply();
  await summarizeFloor(0);
  addReply(true);
  vi.spyOn(host, 'getContext').mockReturnValue({ ...host.getContext()!, chat });
  await summarizeSelected([chat[0].extra!.bbs_leaf!.id, 'leaf-1']);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(generateRaw).toHaveBeenCalledTimes(2);
  for (const [call] of generateRaw.mock.calls) {
    expect(call).toEqual({ prompt: expect.any(Array), responseLength: 65535 });
  }
});

it('routes Query Rewrite through Custom with its independent model and limit', async () => {
  addReply();
  fetchMock.mockImplementation(async () => completions('INTENT: Identify the letter\nQ1: Where was the letter found?'));
  await expect(rewriteQuery()).resolves.toMatchObject({ queries: ['Where was the letter found?'] });
  const [url, , body] = lastCall();
  expect(url).toBe('/api/backends/chat-completions/generate');
  expect(body).toMatchObject({ chat_completion_source: 'custom', custom_url: 'https://rewrite.invalid/api/v1',
    model: 'fixture/rewrite', custom_include_body: '{"enable_thinking":false}', max_tokens: 4321, stream: false });
});

it('routes Embedding and Rerank directly, retaining their separate model IDs', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ data: [{ index: 0, embedding: [1, 0] }] }))
    .mockResolvedValueOnce(Response.json({ results: [{ index: 0, relevance_score: -3.1 }] }));
  await expect(embedTexts(['A letter'])).resolves.toEqual([Float32Array.from([1, 0])]);
  expect(lastCall()).toMatchObject(['https://vector.invalid/api/v1/embeddings', {}, { model: 'fixture/embedding', input: ['A letter'] }]);
  await expect(rerankDocuments('A letter?', ['A letter'], 1)).resolves.toEqual([{ index: 0, score: -3.1 }]);
  expect(lastCall()).toMatchObject(['https://rank.invalid/api/v1/rerank', {}, { model: 'fixture/rerank', documents: ['A letter'], top_n: 1 }]);
});

it('fetches model catalogs through ST status rather than checking the selected model', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ data: [{ id: 'fixture/text-chat' }] }));
  await expect(fetchModels(channels[0])).resolves.toEqual(['fixture/text-chat']);
  const [url, , body] = lastCall();
  expect(url).toBe('/api/backends/chat-completions/status');
  expect(body).toEqual({ chat_completion_source: 'openai', reverse_proxy: channels[0].url, proxy_password: 'synthetic-key' });
});

it('retries the channel URL when ST wraps a provider 404', async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ error: { message: 'Not Found' }, quota_error: false }));
  const result = await testChannel({ ...channels[0] });
  expect(result.ok).toBe(true);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(lastCall()[2].reverse_proxy).toBe('https://utility.invalid/api');
  const [, , body] = lastCall();
  expect(body.model).toBe('fixture/summary');
});

it('retries Query Rewrite when ST wraps provider throttling or downtime', async () => {
  addReply();
  fetchMock.mockResolvedValueOnce(Response.json({ error: { message: 'Too Many Requests' }, quota_error: false }))
    .mockResolvedValueOnce(Response.json({ error: { message: 'Service Unavailable' } }))
    .mockResolvedValueOnce(completions('INTENT: Identify the letter\nQ1: Where was the letter found?'));
  const result = rewriteQuery();
  await vi.runAllTimersAsync();
  await expect(result).resolves.toMatchObject({ queries: ['Where was the letter found?'] });
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('excludes explicit reasoning_effort while retaining the assigned completion model', async () => {
  await requestCompletion({ ...channels[1], excludeParams: ['reasoning_effort'] }, [{ role: 'user', content: 'Test' }]);
  expect(lastCall()[2]).toMatchObject({ chat_completion_source: 'openai', model: 'fixture/compression' });
  expect(lastCall()[2]).not.toHaveProperty('custom_include_body');
  expect(lastCall()[2]).not.toHaveProperty('reasoning_effort');
});

it('rebuilds existing embeddings when the model changes but the summaries do not', async () => {
  addReply(true);
  vi.spyOn(host, 'getContext').mockReturnValue({
    ...host.getContext()!, characterId: 0, characters: [{ avatar: 'routing-fixture.png' }],
  } as STContext);
  const { syncVectorIndex } = await import('@/memory/vector/index');
  const store = await import('@/memory/vector/store');
  type Entry = { leafId: string; docHash: string; payloadHash: string };
  const persisted = new Map<string, Entry>();
  vi.spyOn(store, 'vecReconcile').mockImplementation(async (_database, _scope, present) => ({
    deleted: 0, stalePayload: [], missing: present.filter(e => persisted.get(e.leafId)?.docHash !== e.docHash).map(e => e.leafId),
  }));
  const upsert = vi.spyOn(store, 'vecUpsert').mockImplementation(async (_database, _scope, items) => {
    for (const item of items) persisted.set(item.leafId, item);
    return { upserted: items.length };
  });
  fetchMock.mockResolvedValueOnce(Response.json({ data: [{ index: 0, embedding: [1, 0] }] }));
  expect(await syncVectorIndex()).toEqual({ embedded: 1, payloadUpdated: 0 });
  expect(lastCall()[2].model).toBe('fixture/embedding');
  apiSettings.vector.embedding.model = 'fixture/another-embedding';
  fetchMock.mockResolvedValueOnce(Response.json({ data: [{ index: 0, embedding: [0, 0, 1] }] }));
  expect(await syncVectorIndex()).toEqual({ embedded: 1, payloadUpdated: 0 });
  expect(lastCall()[2].model).toBe('fixture/another-embedding');
  expect(upsert).toHaveBeenCalledTimes(2);
  expect(await syncVectorIndex()).toEqual({ embedded: 0, payloadUpdated: 0 });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('uses an independent model even if Vector Query Rewrite or Rerank inherits its URL and key', async () => {
  apiSettings.vector.queryRewrite.url = '';
  apiSettings.vector.queryRewrite.key = '';
  apiSettings.vector.rerank.url = '';
  apiSettings.vector.rerank.key = '';
  addReply();
  fetchMock.mockResolvedValueOnce(completions('INTENT: Identify the letter\nQ1: Where was the letter found?'))
    .mockResolvedValueOnce(Response.json({ results: [{ index: 0, relevance_score: -3.1 }] }));
  await rewriteQuery();
  expect(lastCall()[2]).toMatchObject({ model: 'fixture/rewrite', custom_url: 'https://vector.invalid/api/v1',
    custom_include_headers: '{"Authorization":"Bearer fixture-vector"}' });
  await rerankDocuments('Letter?', ['A letter'], 1);
  expect(lastCall()).toMatchObject(['https://vector.invalid/api/v1/rerank', { headers: { Authorization: 'Bearer fixture-vector' } },
    { model: 'fixture/rerank' }]);
});

it.each(['embedding', 'rerank'] as const)('fetches the NanoGPT %s model catalog', async role => {
  fetchMock.mockResolvedValueOnce(Response.json({ data: [{ id: 'fixture/' + role }] }));
  await expect(fetchModels({ url: 'https://api.nano-gpt.com/api/v1', key: 'synthetic-key' }, role))
    .resolves.toEqual(['fixture/' + role]);
  expect(fetchMock).toHaveBeenCalledWith('https://api.nano-gpt.com/api/v1/' + role + '-models',
    expect.objectContaining({ headers: { Authorization: 'Bearer synthetic-key' } }));
});
