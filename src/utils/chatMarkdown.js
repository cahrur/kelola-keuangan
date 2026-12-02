// Small, safe markdown renderer for AI chat bubbles.
// Everything is HTML-escaped first, so the output only ever contains the tags
// produced here — never markup coming from the model or the user.

const escapeHtml = (s) =>
    s.replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

const inline = (text) =>
    escapeHtml(text)
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/__([^_]+)__/g, '<strong>$1</strong>')
        .replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, '$1<em>$2</em>')
        .replace(/~~([^~]+)~~/g, '<del>$1</del>');

const cleanSource = (content) =>
    String(content || '')
        .replace(/\r\n?/g, '\n')
        // Reasoning blocks and internal lookup commands must never be shown.
        .replace(/<think(?:ing)?>[\s\S]*?(<\/think(?:ing)?>|$)/gi, '')
        .replace(/^.*CARI_DATA.*$/gm, '')
        // LaTeX-ish wrappers some models emit around numbers.
        .replace(/\\\(|\\\)|\\\[|\\\]/g, '')
        .replace(/\\text\{([^}]*)\}/g, '$1');

const isTableRow = (line) => /^\s*\|.*\|\s*$/.test(line);
const isTableDivider = (line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line);
const splitRow = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function renderChatMarkdown(content) {
    const lines = cleanSource(content).split('\n');
    const html = [];
    let list = null; // 'ul' | 'ol'

    const closeList = () => {
        if (list) {
            html.push(`</${list}>`);
            list = null;
        }
    };

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const trimmed = line.trim();

        if (!trimmed) {
            closeList();
            continue;
        }

        // Fenced code block: show the content as plain preformatted text.
        if (trimmed.startsWith('```')) {
            closeList();
            const body = [];
            i++;
            while (i < lines.length && !lines[i].trim().startsWith('```')) {
                body.push(lines[i]);
                i++;
            }
            if (body.some((l) => l.trim())) {
                html.push(`<pre>${escapeHtml(body.join('\n'))}</pre>`);
            }
            continue;
        }

        // Table
        if (isTableRow(line) && i + 1 < lines.length && isTableDivider(lines[i + 1])) {
            closeList();
            const head = splitRow(line);
            i += 2;
            const rows = [];
            while (i < lines.length && isTableRow(lines[i])) {
                rows.push(splitRow(lines[i]));
                i++;
            }
            i--;
            html.push(
                '<div class="ai-table-wrap"><table><thead><tr>' +
                head.map((c) => `<th>${inline(c)}</th>`).join('') +
                '</tr></thead><tbody>' +
                rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('') +
                '</tbody></table></div>'
            );
            continue;
        }

        // Horizontal rule
        if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) {
            closeList();
            html.push('<hr/>');
            continue;
        }

        // Heading
        const heading = trimmed.match(/^#{1,6}\s+(.*?)\s*#*$/);
        if (heading) {
            closeList();
            html.push(`<p class="ai-heading"><strong>${inline(heading[1])}</strong></p>`);
            continue;
        }

        // Lists
        const bullet = trimmed.match(/^[-*+•]\s+(.*)$/);
        const ordered = trimmed.match(/^(\d+)[.)]\s+(.*)$/);
        if (bullet || ordered) {
            const type = bullet ? 'ul' : 'ol';
            if (list !== type) {
                closeList();
                html.push(ordered && ordered[1] !== '1' ? `<ol start="${Number(ordered[1])}">` : `<${type}>`);
                list = type;
            }
            html.push(`<li>${inline(bullet ? bullet[1] : ordered[2])}</li>`);
            continue;
        }

        // Blockquote
        if (trimmed.startsWith('>')) {
            closeList();
            html.push(`<p>${inline(trimmed.replace(/^>\s?/, ''))}</p>`);
            continue;
        }

        closeList();
        html.push(`<p>${inline(trimmed)}</p>`);
    }
    closeList();
    return html.join('');
}
