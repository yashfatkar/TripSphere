import { writeFileSync } from 'node:fs';
import { endpoints, openapi } from './openapi.js';

// Builds docs/openapi.json and docs/postman_collection.json from the endpoint list.
const docs = new URL('../../../docs/', import.meta.url);
const save = (name: string, data: unknown) => writeFileSync(new URL(name, docs), JSON.stringify(data, null, 2) + '\n');
save('openapi.json', openapi());
const login = {
  listen: 'test',
  script: { exec: ["pm.collectionVariables.set('token', pm.response.json().accessToken)"] },
};
save('postman_collection.json', {
  info: { name: 'TripSphere API', schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json' },
  auth: { type: 'bearer', bearer: [{ key: 'token', value: '{{token}}', type: 'string' }] },
  variable: [{ key: 'baseUrl', value: 'http://localhost:4902/api/v1' }, { key: 'token', value: '' }],
  item: endpoints.map(([method, path, who, summary, body]) => ({
    name: summary,
    ...(path === '/auth/login' && { event: [login] }),
    request: {
      method: method.toUpperCase(), url: `{{baseUrl}}${path.replace('{id}', ':id')}`, description: `Allowed for: ${who}`,
      header: [{ key: 'Content-Type', value: 'application/json' }, ...(path === '/reservations' && method === 'post' ? [{ key: 'Idempotency-Key', value: '{{$guid}}' }] : [])],
      ...(body && { body: { mode: 'raw', raw: path === '/auth/login' ? '{"email":"traveler@demo.test","password":"Demo@1234"}' : '{}' } }),
    },
  })),
});
