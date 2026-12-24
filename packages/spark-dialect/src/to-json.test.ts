import { describe, expect, it } from 'vitest';
import { dateWriter } from './date-writer';
import { toJson } from './to-json';

const write = (text: string, type: string, options = {}) => toJson(text, type, JSON.stringify({ pretty: false, ignoreNullFields: true, ...options }));

describe('toJson', () => {
  it('rilegge i testi che DuckDB mette tra apici', () => {
    expect(write("['NULL', NULL, 'a, b', 'it\\'s', '', a\\b]", 'VARCHAR[]')).toBe('["NULL",null,"a, b","it\'s","","a\\\\b"]');
  });

  it('usa i nomi dei campi dal tipo', () => {
    expect(write("{'a b': 1, 'c\\'d': NULL}", 'STRUCT("a b" INTEGER, "c\'d" DATE)')).toBe('{"a b":1}');
    expect(write("{'a': NULL}", 'STRUCT(a INTEGER)', { ignoreNullFields: false })).toBe('{"a":null}');
  });

  it('va a capo con pretty', () => {
    expect(write("{'a': [{'b': 1}], 'c': {}}", 'STRUCT(a STRUCT(b INTEGER)[], c MAP(VARCHAR, INTEGER))', { pretty: true })).toBe('{\n  "a" : [ {\n    "b" : 1\n  } ],\n  "c" : { }\n}');
  });

  it('si ferma sui tipi che non conosce', () => {
    expect(() => write("{'a': 1 day}", 'STRUCT(a INTERVAL)')).toThrow('INTERVAL');
    expect(() => write('5', 'INTEGER')).toThrow('INVALID_JSON_SCHEMA');
  });
});

describe('dateWriter', () => {
  const moment = { date: new Date('2026-07-02T13:04:05Z'), nanos: 123_456_000 };

  it.each([
    ['dd/MM/yy', '02/07/26'],
    ["EEEE d MMMM yyyy 'alle' h:mm a", 'Thursday 2 July 2026 alle 1:04 PM'],
    ['DDD QQQ yyyy[-MM]', '183 Q3 2026-07'],
    ['HH:mm:ss.SSSSSS XXX', '13:04:05.123456 Z'],
  ])('%s', (pattern, text) => {
    expect(dateWriter(pattern)(moment)).toBe(text);
  });

  it('salta le parti facoltative che una data non ha', () => {
    expect(dateWriter('yyyy[ HH:mm]')({ ...moment, nanos: null })).toBe('2026');
    expect(() => dateWriter('HH:mm')({ ...moment, nanos: null })).toThrow('non ha');
    expect(() => dateWriter('YYYY')).toThrow('usa yyyy');
  });
});
