import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { expect, test } from 'vitest';
import { parse } from 'yaml';

const load = (name) =>
  parse(
    readFileSync(
      new URL(`../umbrel/hearthway/${name}`, import.meta.url),
      'utf8',
    ),
  );

const manifest = load('umbrel-app.yml');
const { services } = load('docker-compose.yml');
const { app_proxy: proxy, hearthway: app, 'data-init': init } = services;
const volume = '${APP_DATA_DIR}/data:/app/data';

test('manifest identifies the app and its port', () => {
  expect(manifest.id).toBe('hearthway');
  expect(manifest.port).toBe(3000);
});

test('app_proxy points at the app service', () => {
  expect(proxy.environment).toEqual({
    APP_HOST: 'hearthway_hearthway_1',
    APP_PORT: 3000,
  });
});

test('the app is reachable only through app_proxy', () => {
  for (const service of Object.values(services)) {
    expect(service).not.toHaveProperty('build');
    expect(service).not.toHaveProperty('ports');
    expect(service).not.toHaveProperty('network_mode');
  }
});

test('both services run the released GHCR image', () => {
  expect(app.image).toBe(`ghcr.io/rmeiio/hearthway:${manifest.version}`);
  expect(init.image).toBe(app.image);
  expect(init.pull_policy).toBe('missing');
});

test('the app trusts the Umbrel proxy and persists its data', () => {
  expect(app.environment).toEqual({
    HEARTHWAY_HOST: '0.0.0.0',
    HEARTHWAY_PORT: '3000',
    HEARTHWAY_DATA_DIR: '/app/data',
    HEARTHWAY_BEHIND_AUTH_PROXY: 'true',
  });
  // HEARTHWAY_ALLOWED_HOSTS could also arrive through an env file.
  expect(app).not.toHaveProperty('env_file');
  expect(app.volumes).toEqual([volume]);
});

test('data-init owns the volume before the app starts', () => {
  expect(init.user).toBe('root');
  expect(init.entrypoint).toEqual(['chown', '-R', 'node:node', '/app/data']);
  expect(init.volumes).toEqual([volume]);
  expect(app.depends_on['data-init'].condition).toBe(
    'service_completed_successfully',
  );
});
