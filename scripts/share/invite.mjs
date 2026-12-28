// Nothing from the request, including rejected codes, is echoed into the page.
export function invitePage({ invalid = false } = {}) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow, noarchive">
  <meta name="referrer" content="same-origin">
  <title>${invalid ? 'Check your code · ' : ''}Private invitation · EchoSocial</title>
  <style>
    * { box-sizing: border-box }
    body {
      margin: 0; min-height: 100vh; min-height: 100dvh; display: grid; place-items: center;
      padding: clamp(14px, 4vw, 44px); color: #19191f; background: #f7f7fb;
      font: 15px/1.52 Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    main {
      width: min(100%, 464px); min-width: 0; padding: clamp(20px, 6vw, 40px);
      border: 1px solid #e5e5eb; border-radius: 24px; background: white;
      box-shadow: 0 16px 55px #2420490b;
    }
    header, button, li { display: flex; gap: 10px; align-items: center }
    header { font-size: 23px; font-weight: 750; letter-spacing: -1.1px }
    svg { flex: none; color: #6746e8; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; fill: none }
    h1 { margin: 28px 0 10px; font-size: clamp(26px, 6vw, 34px); line-height: 1.15; letter-spacing: -.045em }
    p { margin: 0; color: #595a65 }
    form { margin: 24px 0 }
    label { display: block; font-size: 14px; font-weight: 600; margin-bottom: 7px }
    input, button { width: 100%; min-width: 0; min-height: 48px; border-radius: 12px; font: inherit }
    input { border: 1px solid #cbcbd5; padding: 10px 14px; font-size: 17px; letter-spacing: .18em }
    input[aria-invalid="true"] { border-color: #b52a45 }
    [role="alert"] { color: #a2263f; font-size: 14px; margin-top: 9px }
    button {
      margin-top: 16px; border: 0; background: #6746e8; color: white; cursor: pointer;
      justify-content: center; font-weight: 600; touch-action: manipulation;
    }
    button:hover { background: #5635d2 }
    button svg { color: inherit }
    :focus-visible { outline: 3px solid #9479fa; outline-offset: 3px }
    ul {
      display: grid; gap: 12px; list-style: none; margin: 0; padding: 22px 0 0;
      border-top: 1px solid #e5e5eb; font-size: 14px; color: #595a65;
    }
    li { align-items: flex-start }
    li svg { margin-top: 2px }
  </style>
</head>
<body>
  <main>
    <header>
      <svg width="32" height="34" viewBox="0 0 40 40" stroke-width="5.4" aria-hidden="true">
        <path d="M3 17v6m8-14v22m9-27v32m9-25v18m8-13v8"/>
      </svg>
      EchoSocial
    </header>
    <h1>Join a private preview</h1>
    <p id="instructions">Enter the 12-character code from your host. Please keep the link and code private.</p>
    <form method="post" action="/_invite">
      <label for="code">Access code</label>
      <input id="code" name="code" type="password" required minlength="12" maxlength="12"
        autocomplete="one-time-code" autocapitalize="none" spellcheck="false"
        aria-describedby="instructions${invalid ? ' error' : ''}"${invalid ? ' aria-invalid="true" autofocus' : ''}>
      ${invalid ? '<p id="error" role="alert">That code didn’t work. Check all 12 characters and try again.</p>' : ''}
      <button type="submit">Continue
        <svg width="18" height="18" viewBox="0 0 24 24" stroke-width="2" aria-hidden="true"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>
      </button>
    </form>
    <ul>
      <li>
        <svg width="17" height="17" viewBox="0 0 24 24" stroke-width="1.8" aria-hidden="true">
          <circle cx="12" cy="12" r="9.5"/><path d="M12 6v6l4 2"/>
        </svg>
        <span>The preview expires one hour after your host starts it. Accounts and posts are temporary.</span>
      </li>
      <li>
        <svg width="17" height="17" viewBox="0 0 24 24" stroke-width="1.8" aria-hidden="true">
          <path d="m10 5 2 6 6 2-6 2-2 6-2-6-6-2 6-2zM19 2v6m-3-3h6"/>
        </svg>
        <span>All visitors share a total of 3 image attempts and 5 Assistant attempts.</span>
      </li>
      <li>
        <svg width="17" height="17" viewBox="0 0 24 24" stroke-width="1.8" aria-hidden="true">
          <rect x="4" y="10" width="16" height="12" rx="3"/><path d="M7 10V7a5 5 0 0 1 10 0v3m-5 5v2"/>
        </svg>
        <span>If you register, choose a new password you don’t use anywhere else.</span>
      </li>
    </ul>
  </main>
</body>
</html>`
}
