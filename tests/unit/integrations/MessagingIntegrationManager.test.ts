import { beforeEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';
import {
  isMessagingPlatform,
  MessagingIntegrationManager,
} from '../../../src/integrations/MessagingIntegrationManager';
import { Logger } from '../../../src/utils/Logger';

const sdk = vi.hoisted(() => ({
  dingCallback: vi.fn(),
  feishuCallback: vi.fn(),
  acknowledge: vi.fn(),
  addReaction: vi.fn(),
  removeReaction: vi.fn(),
  feishuSend: vi.fn(),
}));

vi.mock('dingtalk-stream', () => ({
  DWClient: class {
    registerCallbackListener = sdk.dingCallback;
    socketCallBackResponse = sdk.acknowledge;
    async getAccessToken() { return 'fixture-token'; }
    async connect() {}
    disconnect() {}
  },
  TOPIC_ROBOT: '/fixture/dingtalk',
}));

vi.mock('@larksuiteoapi/node-sdk', () => ({
  createLarkChannel: () => ({
    on: sdk.feishuCallback,
    addReaction: sdk.addReaction,
    removeReaction: sdk.removeReaction,
    send: sdk.feishuSend,
    async connect() {},
    async disconnect() {},
  }),
  LoggerLevel: { warn: 'warn' },
}));

describe('MessagingIntegrationManager', () => {
  beforeEach(() => vi.clearAllMocks());

  it('未启用时不建立连接，并且公开配置不包含凭据明文', async () => {
    const manager = new MessagingIntegrationManager(
      { enabled: false, clientId: 'ding-id', clientSecret: 'ding-secret' },
      { enabled: false, appId: 'feishu-id', appSecret: 'feishu-secret' },
      new Logger('error'),
      async () => ({ success: true, message: 'ok' }),
    );

    await manager.start();
    const configuration = manager.getPublicConfiguration();
    expect(configuration.dingtalk).toMatchObject({
      state: 'disabled',
      configured: true,
      hasClientId: true,
      hasClientSecret: true,
    });
    expect(configuration.feishu).toMatchObject({
      state: 'disabled',
      configured: true,
      hasAppId: true,
      hasAppSecret: true,
    });
    expect(JSON.stringify(configuration)).not.toContain('ding-secret');
    expect(JSON.stringify(configuration)).not.toContain('feishu-secret');
    await manager.stop();
  });

  it('启用但缺少凭据时返回可展示错误', async () => {
    const manager = new MessagingIntegrationManager(
      { enabled: true },
      { enabled: true },
      new Logger('error'),
      async () => ({ success: true, message: 'ok' }),
    );

    await manager.start();
    expect(manager.getPublicConfiguration().dingtalk).toMatchObject({
      state: 'error',
      configured: false,
      message: expect.stringContaining('Client ID'),
    });
    expect(manager.getPublicConfiguration().feishu).toMatchObject({
      state: 'error',
      configured: false,
      message: expect.stringContaining('App ID'),
    });
  });

  it('只接受受支持的消息平台名', () => {
    expect(isMessagingPlatform('dingtalk')).toBe(true);
    expect(isMessagingPlatform('feishu')).toBe(true);
    expect(isMessagingPlatform('webhook')).toBe(false);
  });

  it('在原飞书消息上添加敲键盘表情，并只移除机器人添加的表情', async () => {
    sdk.addReaction.mockResolvedValueOnce('reaction-from-feishu');
    const manager = new MessagingIntegrationManager(
      { enabled: false },
      { enabled: true, appId: 'feishu-id', appSecret: 'feishu-secret' },
      new Logger('error'),
      async () => ({ success: true, message: 'ok' }),
    );
    await manager.start();
    try {
      const removeReaction = manager.startFeishuProcessingReaction('original-message');
      expect(sdk.addReaction).toHaveBeenCalledWith('original-message', 'Typing');
      expect(sdk.removeReaction).not.toHaveBeenCalled();
      expect(removeReaction).toBeTypeOf('function');
      await removeReaction?.();
      expect(sdk.removeReaction).toHaveBeenCalledWith('original-message', 'reaction-from-feishu');

      sdk.addReaction.mockRejectedValueOnce(new Error('permission denied'));
      const failedReaction = manager.startFeishuProcessingReaction('next-message');
      await failedReaction?.();
      expect(sdk.removeReaction).toHaveBeenCalledTimes(1);
    } finally {
      await manager.stop();
    }
  });

  it('将真实来源标识传给消息管道，并忽略重复投递', async () => {
    const process = vi.fn(async () => ({ commandId: 'fixture', success: true, message: 'ok' }));
    const post = vi.spyOn(axios, 'post').mockResolvedValue({ data: { success: true } });
    const manager = new MessagingIntegrationManager(
      { enabled: true, clientId: 'ding-id', clientSecret: 'ding-secret' },
      { enabled: true, appId: 'feishu-id', appSecret: 'feishu-secret' },
      new Logger('error'),
      process,
    );
    await manager.start();
    try {
      const ding = sdk.dingCallback.mock.calls[0][1];
      const dingEvent = {
        headers: { messageId: 'event-1' },
        data: JSON.stringify({
          msgId: 'ding-message', msgtype: 'text', text: { content: '钉钉消息' },
          conversationId: 'ding-chat', senderStaffId: 'staff-1', senderId: 'account-1',
          sessionWebhook: 'https://oapi.dingtalk.com/robot/sendBySession',
          robotCode: 'fixture-robot-code',
        }),
      };
      await ding(dingEvent);
      await ding({ ...dingEvent, headers: { messageId: 'event-2' } });
      const feishu = sdk.feishuCallback.mock.calls.find(([name]) => name === 'message')?.[1];
      const feishuEvent = { messageId: 'feishu-message', chatId: 'oc-chat', senderId: 'ou-1', content: '飞书消息' };
      await feishu(feishuEvent);
      await feishu(feishuEvent);
      expect(process.mock.calls).toEqual([
        ['钉钉消息', expect.objectContaining({ source: 'dingtalk', userId: 'staff-1', replyRouteId: 'ding-chat:staff-1' })],
        ['飞书消息', expect.objectContaining({ source: 'feishu', userId: 'ou-1', replyRouteId: 'oc-chat:ou-1' })],
      ]);
      expect(sdk.acknowledge).toHaveBeenCalledWith('event-2', { success: true });

      expect(manager.startDingTalkProcessingReaction('ding-chat:staff-1', 'event-1')).toBeUndefined();
      const removeReaction = manager.startDingTalkProcessingReaction('ding-chat:staff-1', 'ding-message');
      const request = {
        robotCode: 'fixture-robot-code', openConversationId: 'ding-chat',
        openMsgId: 'ding-message', emotionType: 1, emotionName: '专注',
      };
      const options = expect.objectContaining({ headers: { 'x-acs-dingtalk-access-token': 'fixture-token' } });
      await vi.waitFor(() => expect(post).toHaveBeenCalledTimes(1));
      expect(post).toHaveBeenNthCalledWith(1, 'https://api.dingtalk.com/v1.0/robot/emotion/reply', request, options);
      await removeReaction?.();
      expect(post).toHaveBeenNthCalledWith(2, 'https://api.dingtalk.com/v1.0/robot/emotion/recall', request, options);

      const markdown = '**仓库**\n\n| 状态 | 名称 |\n| --- | --- |\n| 公开 | [cpx](https://github.com/paoxia/cpx) |';
      await manager.push('feishu', 'ou-1', { content: { text: markdown } }, 'oc-chat:ou-1');
      expect(sdk.feishuSend).toHaveBeenCalledWith('oc-chat', { markdown });
      await manager.push('dingtalk', 'staff-1', {
        msgtype: 'markdown', markdown: { title: 'Codex', text: markdown },
      }, 'ding-chat:staff-1');
      expect(post).toHaveBeenNthCalledWith(3, 'https://oapi.dingtalk.com/robot/sendBySession', {
        msgtype: 'markdown',
        markdown: { title: 'Codex', text: '**仓库**\n\n- 状态：公开；名称：[cpx](https://github.com/paoxia/cpx)' },
      }, expect.objectContaining({
        headers: expect.objectContaining({ 'x-acs-dingtalk-access-token': 'fixture-token' }),
      }));
    } finally {
      await manager.stop();
      post.mockRestore();
    }
  });
});
