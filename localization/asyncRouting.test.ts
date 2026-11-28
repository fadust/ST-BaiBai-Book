
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as client from '@/api/client';
import * as settings from '@/api/settings';
import * as host from '@/st/context';
import * as embed from '@/memory/vector/embed';
import * as vectorIndex from '@/memory/vector/index';
import * as vectorStore from '@/memory/vector/store';
import * as vectorRewrite from '@/memory/vector/rewrite';
import type { STContext, STMessage } from '@/st/context';
import { batchBackfill, checkResummary, summarizeSelected } from '@/memory/engine';
import { loadMemory, memory } from '@/memory/store';
import { createEmptyMemory } from '@/memory/types';
import { runVectorRecall } from '@/memory/vector/recall';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

function reply(mes: string, id?: string): STMessage {
  return { mes, name: 'Narrator', is_system: false, is_user: false, extra: id ? {
    bbs_leaf: { id, text: mes, delta: {}, createdAt: 0, swipe: 0, v: 1 }
  } : {} };
}

const chat: STMessage[] = [];
let chatId = '';
let metadata: Record<string, unknown>;
const setExtensionPrompt = vi.fn();

function switchChat(id: string, messages: STMessage[], meta: Record<string, unknown> = {}) {
  chatId = id;
  metadata = meta;
  chat.splice(0, chat.length, ...messages);
  loadMemory();
}

beforeEach(() => {
  vi.useFakeTimers();
  setExtensionPrompt.mockClear();
  Object.assign(memory, createEmptyMemory());
  Object.assign(settings.apiSettings, { summaryOnlyMode: true, summaryMaxRetries: 0, leafBatchThreshold: 2,
    leafKeepRecent: 0, higherResummaryThreshold: 0, keepRecent: 3 });
  vi.spyOn(settings, 'engineActiveHere').mockReturnValue(true);
  vi.spyOn(settings, 'getChannelForTask').mockReturnValue(null);
  vi.spyOn(client, 'mainApiAvailable').mockReturnValue(true);
  vi.spyOn(host, 'getCheckWorldInfo').mockResolvedValue(null);
  vi.spyOn(host, 'getContext').mockImplementation(() => ({
    chat, chatMetadata: metadata, name1: 'Player', name2: 'Narrator',
    characterId: 0, characters: [{ avatar: 'review-fixture.png' }],
    getCurrentChatId: () => chatId, setExtensionPrompt,
  }) as unknown as STContext);
  switchChat('chat-a', []);
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['automatic', 'manual'])('discards %s compression when the chat switches', async mode => {
  switchChat('chat-a', [reply('A first reply', 'a1'), reply('A second reply', 'a2')]);
  const response = deferred<string>();
  const requests = vi.spyOn(client, 'requestViaMainApi').mockReturnValue(response.promise);
  const job = mode === 'automatic' ? checkResummary() : summarizeSelected(['a1', 'a2']);
  expect(requests).toHaveBeenCalledOnce();

  const destination = {};
  switchChat('chat-b', [reply('B reply', 'b1')], destination);
  response.resolve(JSON.stringify({ summary: 'Compression of Chat A.' }));
  await expect(job).resolves.toEqual(mode === 'automatic' ? 0 : { made: 0 });
  expect(memory.summaries).toEqual([]);
  expect(destination).toEqual({});
});

it('stops rebuild after a chat switch and counts only saved results', async () => {
  switchChat('chat-a', [reply('A first reply', 'a1'), reply('A second reply', 'a2')]);
  const response = deferred<string>();
  const started = deferred<void>();
  const requests = vi.spyOn(client, 'requestViaMainApi')
    .mockImplementationOnce(() => { started.resolve(); return response.promise; })
    .mockResolvedValue(JSON.stringify({ summary: 'Rebuilt B second reply.' }));
  settings.apiSettings.leafBatchThreshold = 0;
  const job = batchBackfill({ rebuild: true });
  await started.promise;

  const destination = [reply('B first reply', 'b1'), reply('B second reply', 'b2')];
  switchChat('chat-b', destination);
  response.resolve(JSON.stringify({ summary: 'Rebuilt A first reply.' }));
  await expect(job).resolves.toEqual({ done: 0, total: 2, cancelled: true });
  expect(chat.map(message => message.extra?.bbs_leaf?.text)).toEqual(['B first reply', 'B second reply']);
  expect(requests).toHaveBeenCalledOnce();
});

it('retries the selected reranker after temporary failure and caches successful rankings', async () => {
  const cache = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => cache.get(k) ?? null,
    setItem: (k: string, v: string) => cache.set(k, v), removeItem: (k: string) => cache.delete(k) });
  Object.assign(settings.apiSettings.vector, { enabled: true });
  Object.assign(settings.apiSettings.vector.rerank, { url: 'https://fixture.invalid/v1', model: 'fixture/reranker' });
  Object.assign(settings.apiSettings.vector.recall, { finalRecallCount: 1, fullTextCount: 1,
    rerankThreshold: 0.5, embeddingThreshold: 0.2 });
  switchChat('chat-a', [reply('Previously', 'a1'), { ...reply('Where is the letter?'), is_user: true }], { bbs_bundles: ['fixture'] });
  vi.spyOn(vectorIndex, 'ensureRecallIndex').mockResolvedValue(undefined);
  vi.spyOn(vectorRewrite, 'rewriteQuery').mockResolvedValue({ intent: 'find letter', queries: ['letter'] });
  vi.spyOn(embed, 'embedTexts').mockResolvedValue([Float32Array.from([1, 0])]);
  vi.spyOn(vectorStore, 'vecSearch').mockResolvedValue({ results: [
    { leafId: 'a2', scope: 'bundle:fixture', similarity: 0.95, queryIndex: 0, document: 'Fallback memory.', mesFull: null, storyTime: null, msgIndex: 1 },
    { leafId: 'a3', scope: 'bundle:fixture', similarity: 0.85, queryIndex: 0, document: 'Reranked memory.', mesFull: null, storyTime: null, msgIndex: 2 },
  ] });
  const rerank = vi.spyOn(embed, 'rerankDocuments')
    .mockRejectedValueOnce(new Error('Transient rate limit'))
    .mockResolvedValue([{ index: 1, score: 0.98 }, { index: 0, score: 0.85 }]);
  await runVectorRecall();
  expect(setExtensionPrompt.mock.lastCall?.[1]).toContain('Fallback memory.');

  await runVectorRecall();
  expect(rerank).toHaveBeenCalledTimes(2);
  expect(setExtensionPrompt.mock.lastCall?.[1]).toContain('Reranked memory.');

  await runVectorRecall();
  expect(rerank).toHaveBeenCalledTimes(2);
  settings.apiSettings.vector.rerank.model = 'fixture/different-reranker';
  await runVectorRecall();
  expect(rerank).toHaveBeenCalledTimes(3);
});
