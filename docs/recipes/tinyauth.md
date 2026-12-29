# Hearthway behind Traefik and Tinyauth

A Docker Compose setup where every request to Hearthway must log in first:

```
internet ──443──> Traefik ──(asks Tinyauth: logged in?)──> Hearthway
```

Only Traefik publishes ports. It gets the HTTPS certificates from Let's Encrypt.
LAN-only HTTP is not covered: the login cookie requires HTTPS.

Files: [`tinyauth/docker-compose.yml`](tinyauth/docker-compose.yml) and
[`tinyauth/.env.example`](tinyauth/.env.example).

## Prerequisites

- A Linux host with Docker and Docker Compose v2, plus `git`.
- A domain you control.
- **Two** DNS records pointing to the host, both under the same parent domain,
  for example `hearthway.example.com` (the app) and `auth.example.com` (the
  login page). With a dynamic DNS service, use two subdomains of your own name
  (`hearthway.myname.duckdns.org`, `auth.myname.duckdns.org`).
- Ports 80 and 443 open to the internet and not used by another program.

## Steps

1. Create the DNS records and wait until they resolve to the host. Do this
   first: if DNS is not ready, Let's Encrypt cannot issue the certificate, and
   repeated failures hit its rate limit.

2. Clone the repository and enter the recipe folder. Run every command below
   from it.

   ```sh
   git clone https://github.com/rmeIIo/hearthway.git
   cd hearthway/docs/recipes/tinyauth
   cp .env.example .env
   chmod 600 .env
   ```

3. Generate the login user. It asks for a username and password and prints
   `username:bcrypt-hash`:

   ```sh
   docker run -it --rm ghcr.io/tinyauthapp/tinyauth:v5.2.0 user create --interactive
   ```

   Answer **no** if asked to format the output for Docker.

4. Edit `.env`:

   | Variable | Value |
   |---|---|
   | `DOMAIN` | Hostname of Hearthway, lowercase, no `https://` |
   | `AUTH_DOMAIN` | Hostname of the login page |
   | `TINYAUTH_APP_URL` | `https://` followed by `AUTH_DOMAIN` |
   | `ACME_EMAIL` | Your email, for Let's Encrypt |
   | `TINYAUTH_USERS` | The line from step 3, **inside single quotes** |
   | `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | Optional LLM provider |

   There is no session secret to generate: Tinyauth 5 does not use one.

5. Build and start:

   ```sh
   docker compose up -d --build
   ```

6. Open `https://DOMAIN/`. You should be sent to the login page, and after
   logging in see Hearthway.

Your data is in `./data` inside the recipe folder. Back it up. `docker compose
down` keeps it, along with the certificates and login sessions; `down -v`
deletes the certificates and sessions.

To update: `git pull`, then `docker compose up -d --build`.

## Check that it is protected

```sh
# Redirects to the login page (a browser user agent gets a redirect, others 401):
curl -sI -A 'Mozilla/5.0' https://hearthway.example.com/

# From another machine, this must fail to connect:
curl http://SERVER_IP:3000/

# A foreign Host inside the network must print 403:
docker compose exec hearthway node -e "require('http').get({port:3000,path:'/api/persona',headers:{host:'evil.example'}},r=>console.log(r.statusCode))"
```

## Risks

- **Hearthway has no login.** Without the proxy, anyone who reaches it can read
  your resume data, change it and spend your LLM quota.
- **`HEARTHWAY_BEHIND_AUTH_PROXY=true` is not authentication.** It only lets the
  app listen beyond loopback, as your statement that an authenticated proxy is
  in front. The app cannot check that this is true.
- **`HEARTHWAY_ALLOWED_HOSTS` must be set.** With the flag above and this list
  empty, the Host check is off, which exposes the API to DNS rebinding. The
  recipe sets it to `DOMAIN`; keep it that way. Loopback names always pass.
- **Publishing port 3000 defeats the proxy.** Adding `ports:` to the
  `hearthway` service gives direct access with no login. Docker's published
  ports also bypass firewalls such as `ufw`.
- **Other containers on the same network skip the login.** Do not attach
  unrelated containers to this project's network.
- **Traefik reads the Docker socket.** `:ro` does not restrict the Docker API:
  whoever takes over Traefik controls the host. Keep the image up to date.
- **One password protects everything.** Use a long, unique one.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| 403 on the Hearthway pages' data | The Host does not match `DOMAIN`. Fix `.env` (lowercase, no port) and run `docker compose up -d`. |
| Login redirects in a loop | The cookie domain does not cover the app. `DOMAIN` and `AUTH_DOMAIN` must share the parent domain, and `TINYAUTH_APP_URL` must be `https://AUTH_DOMAIN`. |
| Password rejected | `TINYAUTH_USERS` must be in single quotes, with single `$` signs. After a few wrong attempts, wait five minutes. |
| Certificate warning in the browser | ACME failed: check DNS and ports 80/443, then `docker compose logs traefik`. |
| `404 page not found` | A container is not running or not healthy yet: `docker compose ps`. |
| Permission errors on `./data` | On Linux the folder is owned by root. `docker compose up -d` runs `data-init` again, which fixes it. |
| `set ... in .env` error | That variable is missing or empty, or you are not in the recipe folder. |
