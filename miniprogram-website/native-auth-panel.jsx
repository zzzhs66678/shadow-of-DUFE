import { useEffect, useRef, useState } from 'react';

// Only the platform-specific WeChat binding step is added to the existing
// account actions. The website keeps its original login and sync forms.
export function NativeWechatBinding({ userId, username }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const generation = useRef(0);
  const api = window.__dufeshNativeAuth;
  const identity = api?.state();
  useEffect(() => {
    const turn = ++generation.current;
    queueMicrotask(() => { if (turn === generation.current) { setOpen(false); setPassword(''); setBusy(false); setFeedback(''); } });
    // This is a numeric request epoch, not a ref to a rendered DOM node.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { generation.current++; api?.cancelBinding(); };
  }, [userId, api]);
  if (!userId || identity?.userId !== userId || !identity.wechatBinding) return null;
  const begin = async () => {
    const turn = ++generation.current;
    setBusy(true); setFeedback('');
    try {
      const result = await api.wechat();
      if (turn !== generation.current) return;
      if (result.needsBinding && result.userId === userId) { setPassword(''); setOpen(true); }
      else if (result.linked) setFeedback('微信已绑定。');
    } catch (error) { if (turn === generation.current) setFeedback(error.message); }
    finally { if (turn === generation.current) setBusy(false); }
  };
  const submit = async event => {
    event.preventDefault();
    if (busy || !password) return;
    const turn = ++generation.current, secret = password;
    setPassword(''); setBusy(true); setFeedback('');
    try {
      await api.bind(secret);
      if (turn === generation.current) { setOpen(false); setFeedback('微信已绑定。'); }
    } catch (error) { if (turn === generation.current) setFeedback(error.message); }
    finally { if (turn === generation.current) setBusy(false); }
  };
  return <>
    <button type="button" disabled={busy || identity.wechatLinked} onClick={begin}>
      {identity.wechatLinked ? '微信已绑定' : busy ? '正在验证微信…' : '绑定微信'}
    </button>
    {feedback && <p className="native-binding-feedback" role="status">{feedback}</p>}
    {open && <form className="native-binding-form" onSubmit={submit}>
      <h3>绑定到 {username || '当前网站账号'}</h3>
      <label>网站密码<input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} disabled={busy} /></label>
      <button type="submit" disabled={busy || !password}>确认绑定</button>
      <button type="button" disabled={busy} onClick={() => { generation.current++; api.cancelBinding(); setPassword(''); setOpen(false); }}>取消</button>
    </form>}
  </>;
}
