import { marked, type MarkedToken, type Token } from 'marked';

export function prefixMarkdownStatus(icon: string, message: string): string {
  const first = marked.lexer(message).find((token) => token.type !== 'space');
  return `${icon}${first && first.type !== 'paragraph' ? '\n\n' : ' '}${message}`;
}

export function formatDingTalkMarkdown(markdown: string): string {
  return dingTalkBlocks(marked.lexer(markdown)).trimEnd();
}

function dingTalkBlocks(tokens: Token[]): string {
  return (tokens as MarkedToken[]).map((token) => {
    switch (token.type) {
      case 'table': {
        const headers = token.header.map((cell) => dingTalkInline(cell.tokens));
        const rows = token.rows.map((row) => `- ${row.map((cell, index) => {
          const text = dingTalkInline(cell.tokens);
          return headers[index] ? `${headers[index]}：${text}` : text;
        }).join('；')}`);
        return `${rows.length ? rows.join('\n') : headers.join('；')}\n\n`;
      }
      case 'code':
        return `${quoteMarkdown(escapeMarkdown(token.text))}\n\n`;
      case 'blockquote':
        return quoteMarkdown(dingTalkBlocks(token.tokens).trimEnd());
      case 'list':
        return token.items.map((item, index) => {
          const bullet = token.ordered ? `${Number(token.start) + index}. ` : '- ';
          const check = item.task ? (item.checked ? '☑ ' : '☐ ') : '';
          const indent = ' '.repeat(bullet.length);
          const body = dingTalkBlocks(item.tokens).trimEnd().replace(/\n/g, `\n${indent}`);
          return `${bullet}${check}${body}`;
        }).join(token.loose ? '\n\n' : '\n') + '\n\n';
      case 'heading':
        return `${'#'.repeat(token.depth)} ${dingTalkInline(token.tokens)}\n\n`;
      case 'paragraph':
      case 'text':
        return token.tokens
          ? dingTalkInline(token.tokens) + (token.raw.match(/\n*$/)?.[0] ?? '')
          : token.raw;
      default:
        return token.raw;
    }
  }).join('');
}

function dingTalkInline(tokens: Token[]): string {
  return (tokens as MarkedToken[]).map((token) => {
    switch (token.type) {
      case 'codespan':
        return escapeMarkdown(token.text);
      case 'del':
        return dingTalkInline(token.tokens);
      case 'strong':
        return `**${dingTalkInline(token.tokens)}**`;
      case 'em':
        return `*${dingTalkInline(token.tokens)}*`;
      default:
        return token.raw;
    }
  }).join('');
}

function quoteMarkdown(text: string): string {
  return text.split('\n').map((line) => `> ${line}`).join('  \n');
}

function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+.!<>~|-]/g, '\\$&');
}

export function previewMarkdown(markdown: string, limit: number): string {
  let preview = '';
  for (const token of marked.lexer(markdown) as MarkedToken[]) {
    const space = limit - preview.length;
    if (token.raw.length <= space) {
      preview += token.raw;
      continue;
    }
    if (token.type === 'table') {
      const table = completeLines(token.raw.trimEnd(), space);
      if (table.split('\n').length >= 3) preview += table;
    } else if (token.type === 'code') {
      const opening = token.raw.split('\n', 1)[0];
      const fence = opening.match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
      if (fence) {
        const code = completeLines(token.text, space - opening.length - fence.length - 2);
        if (code) preview += `${opening}\n${code}\n${fence}`;
      }
    } else if (token.type === 'paragraph') {
      for (const part of token.tokens) {
        const remaining = limit - preview.length;
        if (part.raw.length <= remaining) preview += part.raw;
        else {
          if (part.type === 'text') preview += part.raw.slice(0, remaining).replace(/[\uD800-\uDBFF]$/, '');
          break;
        }
      }
    }
    break;
  }
  return preview.trimEnd();
}

function completeLines(text: string, space: number): string {
  if (text.length <= space) return text;
  const end = text.lastIndexOf('\n', space);
  return end > 0 ? text.slice(0, end) : '';
}
