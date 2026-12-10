const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

const STYLES = `
:root { color-scheme: light dark; }
* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 1.5rem;
  font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  background: #f6f5f2;
  color: #1f2933;
}
main {
  width: min(100%, 26rem);
  background: #fff;
  border: 1px solid #e4e1da;
  border-radius: 0.75rem;
  padding: 1.5rem;
  box-shadow: 0 10px 30px rgb(15 23 42 / 0.06);
}
h1 { margin: 0 0 0.25rem; font-size: 1.5rem; }
h2 { margin: 0 0 0.5rem; font-size: 1rem; }
p { line-height: 1.5; }
.lead { margin: 0 0 1.5rem; color: #52606d; }
section + section { margin-top: 1.5rem; border-top: 1px solid #ece9e2; padding-top: 1.5rem; }
form { display: grid; gap: 0.75rem; }
label { display: grid; gap: 0.25rem; font-size: 0.875rem; font-weight: 600; }
input {
  width: 100%;
  padding: 0.625rem 0.75rem;
  border: 1px solid #cbd2d9;
  border-radius: 0.5rem;
  font: inherit;
  background: #fff;
  color: inherit;
}
input:focus { outline: 2px solid #2563eb; outline-offset: 1px; border-color: #2563eb; }
button {
  padding: 0.625rem 0.875rem;
  border: 1px solid transparent;
  border-radius: 0.5rem;
  font: inherit;
  font-weight: 600;
  cursor: pointer;
  background: #1f2933;
  color: #fff;
}
button.secondary { background: #fff; color: #1f2933; border-color: #cbd2d9; }
.actions { display: flex; gap: 0.75rem; margin-top: 1rem; }
.actions button { flex: 1; }
.status { min-height: 1.5rem; margin: 1rem 0 0; font-size: 0.875rem; color: #52606d; }
.status.error { color: #b42318; }
dl { display: grid; grid-template-columns: auto 1fr; gap: 0.5rem 1rem; margin: 1.5rem 0; font-size: 0.875rem; }
dt { font-weight: 600; }
dd { margin: 0; overflow-wrap: anywhere; }
@media (prefers-color-scheme: dark) {
  body { background: #111827; color: #e5e7eb; }
  main { background: #1f2937; border-color: #374151; }
  .lead, .status { color: #9ca3af; }
  input { background: #111827; border-color: #4b5563; }
  button { background: #e5e7eb; color: #111827; }
  button.secondary { background: #1f2937; color: #e5e7eb; border-color: #4b5563; }
  section + section { border-color: #374151; }
}
`;

function htmlResponse(body: string, status = 200): Response {
  return new Response(body, { status, headers: HTML_HEADERS });
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      case "'":
        return "&#39;";
      default:
        return character;
    }
  });
}

const ERROR_MESSAGE_SCRIPT = `
  function errorMessage(data) {
    if (!data) return "Request failed.";
    if (typeof data.message === "string") return data.message;
    if (typeof data.error === "string") return data.error;
    return "Request failed.";
  }
`;

export function signInPage(): Response {
  return htmlResponse(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in · Stockroom notes</title>
<style>${STYLES}</style>
</head>
<body>
<main>
<h1>Stockroom notes</h1>
<p class="lead">Sign in to connect your notes to Claude.</p>
<section>
<h2>Sign in</h2>
<form id="sign-in-form">
<label>Email <input name="email" type="email" autocomplete="email" required></label>
<label>Password <input name="password" type="password" autocomplete="current-password" minlength="8" required></label>
<button type="submit">Sign in</button>
</form>
</section>
<section>
<h2>Create an account</h2>
<form id="sign-up-form">
<label>Name <input name="name" type="text" autocomplete="name" required></label>
<label>Email <input name="email" type="email" autocomplete="email" required></label>
<label>Password <input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
<button type="submit">Create account</button>
</form>
</section>
<p id="status" class="status" role="status" aria-live="polite"></p>
</main>
<script>
${ERROR_MESSAGE_SCRIPT}
(function () {
  var oauthQuery = window.location.search.slice(1);
  var status = document.getElementById("status");

  function setStatus(message, isError) {
    status.textContent = message;
    status.className = isError ? "status error" : "status";
  }

  function send(path, payload) {
    setStatus("Working...", false);
    var body = {};
    for (var key in payload) {
      if (Object.prototype.hasOwnProperty.call(payload, key)) body[key] = payload[key];
    }
    if (oauthQuery) body.oauth_query = oauthQuery;
    fetch(path, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify(body)
    }).then(function (response) {
      return response.json().then(function (data) {
        return { response: response, data: data };
      });
    }).then(function (result) {
      if (!result.response.ok) {
        setStatus(errorMessage(result.data), true);
        return;
      }
      if (result.data.redirect && result.data.url) {
        window.location.href = result.data.url;
        return;
      }
      setStatus("Signed in. Return to Claude and try connecting again.", false);
    }).catch(function () {
      setStatus("Network error. Try again.", true);
    });
  }

  document.getElementById("sign-in-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var form = new FormData(event.currentTarget);
    send("/api/auth/sign-in/email", {
      email: form.get("email"),
      password: form.get("password")
    });
  });

  document.getElementById("sign-up-form").addEventListener("submit", function (event) {
    event.preventDefault();
    var form = new FormData(event.currentTarget);
    send("/api/auth/sign-up/email", {
      name: form.get("name"),
      email: form.get("email"),
      password: form.get("password")
    });
  });
})();
</script>
</body>
</html>`);
}

export function consentPage({
  clientId,
  redirectUri,
  scope,
}: {
  clientId: string;
  redirectUri: string;
  scope: string;
}): Response {
  const scopes = scope.split(/\s+/).filter(Boolean);
  return htmlResponse(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connect an app · Stockroom notes</title>
<style>${STYLES}</style>
</head>
<body>
<main>
<h1>Connect this app?</h1>
<p class="lead">Stockroom notes will let this app read and write notes for your company.</p>
<dl>
<dt>App</dt><dd>${escapeHtml(clientId)}</dd>
<dt>Redirects to</dt><dd>${escapeHtml(redirectUri)}</dd>
<dt>Scopes</dt><dd>${escapeHtml(scopes.length > 0 ? scopes.join(", ") : "No scopes requested")}</dd>
</dl>
<p>Only continue if you started this connection yourself.</p>
<div class="actions">
<button id="accept" type="button">Allow</button>
<button id="deny" type="button" class="secondary">Deny</button>
</div>
<p id="status" class="status" role="status" aria-live="polite"></p>
</main>
<script>
${ERROR_MESSAGE_SCRIPT}
(function () {
  var oauthQuery = window.location.search.slice(1);
  var status = document.getElementById("status");

  function setStatus(message, isError) {
    status.textContent = message;
    status.className = isError ? "status error" : "status";
  }

  function decide(accept) {
    setStatus(accept ? "Approving..." : "Denying...", false);
    fetch("/api/auth/oauth2/consent", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json"
      },
      body: JSON.stringify({ accept: accept, oauth_query: oauthQuery })
    }).then(function (response) {
      return response.json().then(function (data) {
        return { response: response, data: data };
      });
    }).then(function (result) {
      if (!result.response.ok) {
        setStatus(errorMessage(result.data), true);
        return;
      }
      if (result.data.redirect && result.data.url) {
        window.location.href = result.data.url;
        return;
      }
      setStatus("Consent recorded. Return to Claude.", false);
    }).catch(function () {
      setStatus("Network error. Try again.", true);
    });
  }

  document.getElementById("accept").addEventListener("click", function () {
    decide(true);
  });
  document.getElementById("deny").addEventListener("click", function () {
    decide(false);
  });
})();
</script>
</body>
</html>`);
}

export function invalidConsentPage(): Response {
  return htmlResponse(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Invalid consent link · Stockroom notes</title>
<style>${STYLES}</style>
</head>
<body>
<main>
<h1>This consent link is invalid or has expired.</h1>
<p class="lead">Go back to Claude and start the connection again.</p>
</main>
</body>
</html>`, 400);
}
