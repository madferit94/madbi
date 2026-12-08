import { createCodexChatHandlers } from '../../../../../lib/codex-chat-gate.mjs';
import { installedCodexAccountConfirmed, resolveInstalledCodexOwner } from '../../../../../lib/codex-installed-session.server.mjs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const {GET,POST} = createCodexChatHandlers(resolveInstalledCodexOwner, installedCodexAccountConfirmed);
