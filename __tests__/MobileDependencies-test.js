const pick = require('../src/compat/pickThemeProps')
const decode = require('../src/compat/decodeQueryValue')
const queryString = require('query-string')

jest.mock('decode-uri-component', () => require('../src/compat/decodeQueryValue'))

test('navigation keeps spaces, escaped delimiters, repeated values and Unicode', () => {
  expect(queryString.parse('title=Paris+%26+London&name=Mus%C3%A9e&tag=a%2Bb&tag=1%2F2'))
    .toEqual({ title: 'Paris & London', name: 'Musée', tag: ['a+b', '1/2'] })
  expect(decode('%252B')).toBe('%2B')
  expect(queryString.parse('city=London&ref=%XX')).toEqual({ city: 'London', ref: '%XX' })
  expect(decode('%')).toBe('%')
})

test('theme selection keeps own literal keys and false or zero values', () => {
  const source = Object.assign(Object.create({ inherited: 1 }), {
    margin: 0, disabled: false, color: 'black', 'size.lg': 40, size: { other: 1 }
  })
  expect(pick(source, ['size.lg', 'size.other', 'disabled', 'margin', 'inherited']))
    .toEqual({ 'size.lg': 40, disabled: false, margin: 0 })
  expect(pick(null, ['color'])).toEqual({})
})

test('theme selection ignores reserved property names', () => {
  const props = JSON.parse('{"__proto__":1,"constructor":2,"prototype":3,"padding":0}')
  const result = pick(props, Object.keys(props))
  expect(Object.keys(result)).toEqual(['padding'])
  expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
})
