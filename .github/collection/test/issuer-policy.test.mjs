import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

test('checkout permits HTTPS bank challenges while limiting scripts and connections', () => {
  const html = readFileSync(new URL('../../../order/index.html', import.meta.url), 'utf8');
  const policies = [...html.matchAll(/<meta\b[^>]*>/gi)]
    .map(([tag]) => Object.fromEntries([...tag.matchAll(/([\w-]+)\s*=\s*(["'])(.*?)\2/gs)]
      .map(([, name, , value]) => [name.toLowerCase(), value])))
    .filter(meta => meta['http-equiv']?.toLowerCase() === 'content-security-policy');
  assert.ok(policies.length, 'The checkout must retain its content security policy');

  // Browsers enforce every policy. A second, narrower policy can block the bank again.
  for (const {content} of policies) {
    const directives = new Map();
    for (const directive of content.split(';')) {
      const [name, ...sources] = directive.trim().split(/\s+/);
      if (!directives.has(name.toLowerCase())) directives.set(name.toLowerCase(), sources);
    }
    for (const name of ['frame-src', 'form-action']) {
      assert.deepEqual(directives.get(name), ['https:'], name + ' must allow any HTTPS issuing bank');
    }
    for (const name of ['script-src', 'connect-src']) {
      const sources = directives.get(name);
      assert.ok(sources?.length, name + ' must remain restricted');
      for (const source of sources) {
        assert.ok(source === "'self'" || /^https:\/\/[a-z\d.-]+$/i.test(source),
          name + ' must use explicit origins');
      }
    }
  }
});
