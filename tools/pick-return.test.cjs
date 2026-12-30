// node --test tools/pick-return.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// app.js is a classic browser script. Exercise its recommendation helpers without a DOM or fare requests.
const source = fs.readFileSync(path.join(__dirname, '../SocialStrats/SocialStrats/wwwroot/app.js'), 'utf8');
const helpers = ['clock', 'localHours', 'easyHours', 'within'].map(key =>
  source.split('\n').find(line => line.startsWith('const ' + key + ' = ')));
const fn = source.slice(source.indexOf('function pickReturn('), source.indexOf('function ranked('));
const pick = (fares, max = null) => vm.runInNewContext([...helpers, fn, 'pickReturn(fares)'].join('\n'), { fares, max });

const first = {
  price: 40, currency: 'EUR', nights: 2,
  out: { departs: '2027-01-08T19:00', arrives: '2027-01-08T21:00' },
  back: { departs: '2027-01-10T09:00', arrives: '2027-01-10T11:00' }
};
const later = { ...first, price: 46, back: { departs: '2027-01-10T18:00', arrives: '2027-01-10T20:00' } };
test('nine extra hours justify a modest premium without modifying the ordinary list', () => {
  const fares = Object.freeze([first, later]);
  assert.equal(pick(fares), later);
  assert.equal(pick(fares, 46), later);
  assert.equal(pick(fares, 45), first);
  assert.equal(pick(fares, 40), first);
});
test('prefer the biggest time gain per relative premium, including equal prices', () => {
  const free = { ...later, price: 40 };
  assert.equal(pick([first, free, later]), free);
  assert.equal(pick([first, { ...later, price: 44, back: { ...later.back, departs: '2027-01-10T13:00' } }, later]), later);
});
test('avoid different trip lengths, mismatched currencies, new awkward hours and poor value', () => {
  for (const changes of [
    { nights: 3 }, { currency: 'GBP' }, { back: null }, { price: 52 },
    { back: { ...later.back, arrives: '2027-01-10T23:45' } },
    { back: { ...later.back, departs: '2027-01-10T14:00' } },
    { price: 40, back: { ...later.back, departs: '2027-01-10T12:59' } }
  ]) assert.equal(pick([first, { ...later, ...changes }]), first);
});
test('one-way and single-result searches keep the cheapest option', () => {
  const oneWay = { ...first, back: null };
  assert.equal(pick([oneWay, later]), oneWay);
  assert.equal(pick([first]), first);
});
