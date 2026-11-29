import { describe, expect, it } from 'vitest';
import { formatDingTalkMarkdown, prefixMarkdownStatus, previewMarkdown } from '../../../src/core/MessageMarkdown';

describe('机器人回复 Markdown', () => {
  it('将钉钉表格和代码转换成可读的列表及引用', () => {
    const body = [
      '**`paoxia`**',
      '',
      '| 状态 | 仓库 |',
      '| --- | --- |',
      '| 公开 | [cpx](https://github.com/paoxia/cpx) |',
      '',
      '```text',
      'gh repo list',
      '| 这个管道符保留在代码里 |',
      '```',
    ].join('\n');
    const output = formatDingTalkMarkdown(body);
    expect(output).toContain('**paoxia**');
    expect(output).toContain('- 状态：公开；仓库：[cpx](https://github.com/paoxia/cpx)');
    expect(output).toContain('> gh repo list');
    expect(output).toContain('> \\| 这个管道符保留在代码里 \\|');
    expect(output).not.toMatch(/```|\| --- \|/);
  });

  it('将状态图标放在块级内容前，保留飞书原生表格语法', () => {
    const table = '| 状态 | 仓库 |\n| --- | --- |\n| 公开 | cpx |';
    expect(prefixMarkdownStatus('✅', table)).toBe(`✅\n\n${table}`);
    expect(prefixMarkdownStatus('✅', '已绑定')).toBe('✅ 已绑定');
  });

  it('长回复预览保留完整表格行、围栏和内联链接', () => {
    const table = '| 状态 | 仓库 |\n| --- | --- |\n| 公开 | cpx |';
    expect(previewMarkdown(`${table}\n| 私有 | other-project |`, table.length + 10)).toBe(table);
    const fence = '```sh\ngh repo list\n```';
    expect(previewMarkdown('```sh\ngh repo list\n' + 'long'.repeat(30) + '\n```', fence.length + 5)).toBe(fence);
    expect(previewMarkdown('仓库 [名称](https://github.com/paoxia/cpx)', 12)).toBe('仓库');
  });
});
