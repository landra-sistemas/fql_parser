import { expect } from 'chai'
import { FQLParser, SQLParser, InvalidKeyError } from '../src/index.mjs'

describe('Security Tests', () => {
    it('rejects invalid SQL identifiers', () => {
        const parser = new SQLParser('users')
        expect(() => parser.sanitizeIdentifier('users; DROP TABLE users--')).to.throw('Invalid table name')
        expect(() => parser.sanitizeIdentifier('users name')).to.throw('Invalid table name')
    })

    it('rejects fulltext queries without a valid table name', () => {
        const parser = new FQLParser({ allowGlobalSearch: true })
        const data = parser.parse('+testing')
        expect(() => new SQLParser().parse(data)).to.throw('Invalid table name')
    })

    it('sanitizes dangerous operators in plain queries', () => {
        const parser = new FQLParser()
        const input = 'a&b|c!d:(e)\\f -- /* */'
        const sanitized = parser.parseValueForPlainQuery(input)

        expect(sanitized).to.not.include('&')
        expect(sanitized).to.not.include('|')
        expect(sanitized).to.not.include('!')
        expect(sanitized).to.not.include('(')
        expect(sanitized).to.not.include(')')
        expect(sanitized).to.not.include('\\')
        expect(sanitized).to.not.include('--')
        expect(sanitized).to.not.include('/*')
        expect(sanitized).to.not.include('*/')
    })

    describe('Field keys', () => {
        const jsonbParser = () => new FQLParser({ aliases: { '*': "data->>'{{key}}'" }, caseInsensitive: true })

        it('rejects SQL injection through the key with a wildcard alias', () => {
            expect(() => jsonbParser().parse("x')=''OR(1=1)--:a")).to.throw(InvalidKeyError, 'Invalid key')
        })

        it('rejects SQL injection through the key without aliases', () => {
            expect(() => new FQLParser().parse('1=1)OR(1:a')).to.throw(InvalidKeyError)
        })

        it('rejects SQL injection through the key inside groups', () => {
            expect(() => jsonbParser().parse("name:a OR (x')OR('1:a)")).to.throw(InvalidKeyError)
        })

        const unsafeKeys = [
            "a'b", 'a"b', 'a(b', 'a)b', 'a;b', 'a--b', '-a', 'a-', '+a', 'a.', '.a', 'a..b',
            'a/*b*/', '$1', 'a$b', 'a?b', 'a\\b', 'a,b', 'a[0]', 'a{b}', '1a', 'a#0', 'a@b', 'año'
        ]
        for (const key of unsafeKeys) {
            it(`rejects unsafe key: ${key}`, () => {
                expect(() => jsonbParser().checkAliases(key)).to.throw(InvalidKeyError)
                expect(() => new FQLParser().checkAliases(key)).to.throw(InvalidKeyError)
            })
        }

        const safeKeys = ['name', '_id', 'Name2', 'pid.name', 'table1.column_a', 'items.0.code', 'x-request-id', 'a-b.c-d']
        for (const key of safeKeys) {
            it(`accepts key: ${key}`, () => {
                expect(jsonbParser().checkAliases(key)).to.equal(`data->>'${key}'`)
                expect(new FQLParser().checkAliases(key)).to.equal(key)
            })
        }

        it('exposes the error code and the rejected key', () => {
            try {
                jsonbParser().parse("a'b:1")
                expect.fail('should have thrown')
            } catch (e) {
                expect(e).to.be.instanceOf(InvalidKeyError)
                expect(e.code).to.equal('INVALID_KEY')
                expect(e.key).to.equal("a'b")
            }
        })

        it('does not resolve inherited properties as aliases', () => {
            const parser = new FQLParser({ aliases: { name: 'users.name' } })
            for (const key of ['toString', 'constructor', '__proto__', 'hasOwnProperty']) {
                expect(parser.parse(`${key}:x`)[0].key).to.equal(key)
            }
            expect(jsonbParser().parse('constructor:x')[0].key).to.equal("data->>'constructor'")
        })
    })

    describe('allowedKeys', () => {
        it('rejects keys outside the list with an explicit error', () => {
            const parser = new FQLParser({ allowedKeys: ['name'] })
            expect(() => parser.parse('name:a AND password:b')).to.throw(InvalidKeyError, 'Key not allowed: password')
        })

        it('checks the key as written, before aliases', () => {
            const parser = new FQLParser({ allowedKeys: ['usr', 'pid.name'], aliases: { usr: 'users.name', '*': "data->>'{{key}}'" } })
            const data = parser.parse('usr:a AND pid.name:b')
            expect(data[0].key).to.equal('users.name')
            expect(data[1].key).to.equal("data->>'pid.name'")
            expect(() => parser.parse('users.name:a')).to.throw('Key not allowed')
        })

        it('still rejects unsafe keys even when listed', () => {
            const parser = new FQLParser({ allowedKeys: ["x')OR('1"] })
            expect(() => parser.parse("x')OR('1:a")).to.throw('Invalid key')
        })

        it('rejects every key with an empty list', () => {
            expect(() => new FQLParser({ allowedKeys: [] }).parse('name:a')).to.throw('Key not allowed')
        })

        it('validates the option type', () => {
            expect(() => new FQLParser({ allowedKeys: 'name' })).to.throw(TypeError, 'allowedKeys must be an array of strings')
            expect(() => new FQLParser({ allowedKeys: ['name', 1] })).to.throw(TypeError, 'allowedKeys must be an array of strings')
        })
    })

    describe('Global search options', () => {
        it('rejects invalid globalSearchColumn', () => {
            for (const value of ['', 'a b', 'search_vector; DROP TABLE x', '"x"', 'a..b', 1]) {
                expect(() => new SQLParser('entities', 'pg', { globalSearchColumn: value })).to.throw(TypeError, 'globalSearchColumn')
            }
        })

        it('rejects invalid globalSearchConfig', () => {
            for (const value of ['', "simple', ?) OR (1=1", 'a b', "'simple'", 1]) {
                expect(() => new SQLParser('entities', 'pg', { globalSearchConfig: value })).to.throw(TypeError, 'globalSearchConfig')
            }
        })

        it('rejects non object options', () => {
            expect(() => new SQLParser('entities', 'pg', 'search_vector')).to.throw(TypeError, 'options must be an object')
        })
    })
})
