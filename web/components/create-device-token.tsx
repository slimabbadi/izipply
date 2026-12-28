'use client';

import { useActionState } from 'react';
import { createDeviceTokenAction } from '@/lib/actions';
import { SAVE_FAILED, keepDraft } from '@/lib/keep-draft';
import { Button, SETTING_ACTION } from '@/components/ui/button';

type TokenResult = Parameters<typeof createDeviceTokenAction>[0];

export function CreateDeviceToken() {
  const [result, create, pending] = useActionState(
    (previous: TokenResult, form: FormData) => keepDraft<TokenResult>(createDeviceTokenAction(previous, form), { message: SAVE_FAILED }),
    null,
  );
  const created = result && 'token' in result ? result : undefined;
  return (
    <form action={create}>
      <div className="setting-body">
        <label className="field">
          <span>Device name</span>
          <input type="text" name="name" placeholder="Work laptop" maxLength={80} required />
        </label>
        <label className="field">
          <span>Token type</span>
          <select name="scope" defaultValue="sync">
            <option value="sync">Browser extension</option>
            <option value="mcp">MCP client</option>
          </select>
        </label>
        {created && (
          <label className="field">
            <span>Device token</span>
            <input type="text" readOnly value={created.token} onFocus={(event) => event.currentTarget.select()} />
            <small>
              Copy this token into {created.scope === 'mcp' ? 'your MCP client' : 'the extension'}. You can only see it now.
            </small>
          </label>
        )}
        {result && 'message' in result && <p className="problem" role="alert">{result.message}</p>}
      </div>
      <div className="setting-foot">
        <Button type="submit" className={SETTING_ACTION} disabled={pending}>{pending ? 'Creating…' : 'Create device token'}</Button>
      </div>
    </form>
  );
}
