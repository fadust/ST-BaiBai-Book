import { getContext } from './context';

/** ST 在切聊天时会复用消息数组，因此也捕获聊天身份和原首楼。 */
export function trackActiveChat(ctx = getContext()): () => boolean {
  if (!ctx) return () => false;
  const { chat, characterId, groupId } = ctx;
  const chatId = ctx.getCurrentChatId?.();
  const firstMessage = chat?.[0];
  return () => {
    const active = getContext();
    return !!active && active.chat === chat && active.getCurrentChatId?.() === chatId
      && active.characterId === characterId && active.groupId === groupId && chat?.[0] === firstMessage;
  };
}
