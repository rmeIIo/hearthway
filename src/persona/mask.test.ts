import { expect, test } from 'vitest';
import { maskText, stripMarkers } from './mask.js';

test.each([
  ['ana@example.com', 'EMAIL'],
  ['ANA.SILVA@EXAMPLE.COM.BR', 'EMAIL'],
  ['+55 41 9 9999-9999', 'PHONE'],
  ['+5541999990000', 'PHONE'],
  ['(41) 99999-0000', 'PHONE'],
  ['41999990000', 'PHONE'],
  ['(41) 3333-4444', 'PHONE'],
  ['99999-0000', 'PHONE'],
  ['3333-4444', 'PHONE'],
  ['+1 555 0100', 'PHONE'],
  ['123.456.789-09', 'DOC'],
  ['123456789-09', 'DOC'],
  ['12345678909', 'DOC'],
  ['12.345.678/0001-95', 'DOC'],
  ['12345678000195', 'DOC'],
  ['12.345.678-9', 'DOC'],
])('masks %s', (value, kind) => {
  const { masked, restore } = maskText(`Contact: ${value}.`);

  expect(masked).toBe(`Contact: [[${kind}_1]].`);
  expect(restore(masked)).toBe(`Contact: ${value}.`);
});

test.each([
  '(41)\u00a099999\u00a00000',
  '(41) 99999\u20130000',
  '(41) 99999\u20110000',
  '+55\u00a041\u00a099999\u20110000',
  '+1\u00a0555\u20130100',
  '99999\u20130000',
  '3333\u20134444',
])('masks %j, as pasted from PDF or Word', (value) => {
  expect(maskText(`Contact: ${value}.`).masked).toBe('Contact: [[PHONE_1]].');
});

test('the address stops before a marker', () => {
  const { masked, restore } = maskText('Rua X 10 - (41) 99999-0000 - a@b.com');

  expect(masked).toBe('[[ADDRESS_1]] - [[PHONE_1]] - [[EMAIL_1]]');
  expect(restore('[[ADDRESS_1]]')).toBe('Rua X 10');
});

test('masks an RG written without punctuation', () => {
  expect(maskText('RG: 123456789').masked).toBe('RG: [[DOC_1]]');
});

test.each([
  ['Rua das Flores, 123', '[[ADDRESS_1]], 123'],
  ['R. das Flores', '[[ADDRESS_1]]'],
  ['Av. Central 45\nx', '[[ADDRESS_1]]\nx'],
  ['Avenida Central, Curitiba', '[[ADDRESS_1]], Curitiba'],
  ['Travessa do Sol', '[[ADDRESS_1]]'],
  ['Endereço: Alameda Azul, 9', 'Endereço: [[ADDRESS_1]], 9'],
])('masks the address in %j', (text, masked) => {
  expect(maskText(text).masked).toBe(masked);
});

test('reuses the marker of a repeated value and numbers new ones', () => {
  const { masked } = maskText('a@example.com b@example.com A@EXAMPLE.COM');

  expect(masked).toBe('[[EMAIL_1]] [[EMAIL_2]] [[EMAIL_1]]');
});

test('masks the literal contact values, whatever their shape', () => {
  const { masked, restore } = maskText(
    'I live at 1 sample street (ID ab-77).',
    {
      address: '1 Sample Street',
      documents: 'AB-77',
      phone: '',
    },
  );

  expect(masked).toBe('I live at [[ADDRESS_1]] (ID [[DOC_1]]).');
  expect(restore('[[ADDRESS_1]]')).toBe('1 sample street');
});

test('leaves text without personal data as it is', () => {
  const text =
    'Acme, 2019-2021 (2019 - present, 2019\u20132021). Cut costs by 40% for 12000 users, R$ 1.200.000.\nBuilt a rua-level map.';

  expect(maskText(text).masked).toBe(text);
});

test('removes a marker the model made up', () => {
  const { restore } = maskText('a@example.com');

  expect(restore('[[EMAIL_1]] [[PHONE_7]]')).toBe('a@example.com ');
});

test('strips every marker from text', () => {
  expect(stripMarkers('Sent [[EMAIL_1]] reports to [[PHONE_9]]')).toBe(
    'Sent reports to',
  );
});
