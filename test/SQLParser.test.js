import { expect } from 'chai'
import { FQLParser, SQLParser } from '../src/index.mjs'

describe('SQLParser', () => {

    describe('Constructor Validation', () => {
        it('Constructor: rejects invalid table type', () => {
            expect(() => new SQLParser(123)).to.throw('table must be a non-empty string when provided');
        })

        it('Constructor: rejects invalid dialect type', () => {
            expect(() => new SQLParser('users', 123)).to.throw('dialect must be a non-empty string');
        })

        it('Constructor: rejects unsupported dialect', () => {
            expect(() => new SQLParser('users', 'mongo')).to.throw('Unsupported dialect: mongo');
        })
    })

    describe('Parse Simple Query', () => {

        it('Parse: OR logic', () => {

            const parser = new FQLParser();

            const data = parser.parse("test:value OR (asdfasdf:fdfdsfd)")

            expect(data).not.to.be.null;
            expect(data).to.be.an("array");
            expect(data).to.have.lengthOf(2);

            const str = new SQLParser().parse(data);

            expect(str).to.be.an("object");
            expect(str).to.have.property("query");
            expect(str.query).to.contain("OR");

            console.log(str);

        })
        it('Parse: Between', () => {

            const parser = new FQLParser();

            const data = parser.parse("test:[a TO z]")

            expect(data).not.to.be.null;
            expect(data).to.be.an("array");
            expect(data).to.have.lengthOf(1);

            const str = new SQLParser().parse(data);

            expect(str).to.be.an("object");
            expect(str).to.have.property("query");
            expect(str.query).to.contain("BETWEEN");

            console.log(str);

        })

        it('Parse: IN', () => {

            const parser = new FQLParser();

            const data = parser.parse("test2:asdf,fdsf,asdf")

            expect(data).not.to.be.null;
            expect(data).to.be.an("array");
            expect(data).to.have.lengthOf(1);

            const str = new SQLParser().parse(data);

            expect(str).to.be.an("object");
            expect(str).to.have.property("query");
            expect(str.query).to.contain("IN");

            console.log(str);

        })

        it('Parse: withQuotes', () => {

            const parser = new FQLParser();

            const data = parser.parse('test:"query larga con espacios"')

            expect(data).not.to.be.null;
            expect(data).to.be.an("array");
            expect(data).to.have.lengthOf(1);

            const str = new SQLParser().parse(data);

            expect(str).to.be.an("object");
            expect(str).to.have.property("query");
            expect(str.query).to.contain("LIKE");

            console.log(str);

        })

        it('Parse: fulltext', () => {

            const parser = new FQLParser({ allowGlobalSearch: true });

            const data = parser.parse('+testing')

            expect(data).not.to.be.null;
            expect(data).to.be.an("array");
            expect(data).to.have.lengthOf(1);

            const str = new SQLParser("table").parse(data);

            expect(str).to.be.an("object");
            expect(str).to.have.property("query");
            expect(str.query).to.contain("vector");

            console.log(str);

        })

    })

    describe('Groups and logic operators', () => {
        const sql = (q) => new SQLParser('rule', 'pg')
            .parse(new FQLParser({ caseInsensitive: true, allowGlobalSearch: true }).parse(q))
            .query.replace(/\s+/g, ' ').trim();
        const tsv = 'to_tsvector("rule"::text) @@ to_tsquery(?)';

        const cases = [
            ['(a:1 OR b:2) (c:3 OR d:4)', '(a ILIKE ? OR b ILIKE ?) AND (c ILIKE ? OR d ILIKE ?)'],
            ['(a:1 OR b:2) AND (c:3 OR d:4)', '(a ILIKE ? OR b ILIKE ?) AND (c ILIKE ? OR d ILIKE ?)'],
            ['(a:1 OR b:2) OR (c:3 OR d:4)', '(a ILIKE ? OR b ILIKE ?) OR (c ILIKE ? OR d ILIKE ?)'],
            ['(a:1 OR b:2) x:1', '(a ILIKE ? OR b ILIKE ?) AND x ILIKE ?'],
            ['(a:1 OR b:2) OR x:1', '(a ILIKE ? OR b ILIKE ?) OR x ILIKE ?'],
            ['x:1 AND (a:1 OR b:2)', 'x ILIKE ? AND (a ILIKE ? OR b ILIKE ?)'],
            ['x:1 OR (a:1 OR b:2) y:2', 'x ILIKE ? OR (a ILIKE ? OR b ILIKE ?) AND y ILIKE ?'],
            ['((a:1 OR b:2) (c:3 OR d:4)) OR x:1', '((a ILIKE ? OR b ILIKE ?) AND (c ILIKE ? OR d ILIKE ?)) OR x ILIKE ?'],
            ['(a:1) AND (a:1) OR (b:2)', '(a ILIKE ?) AND (a ILIKE ?) OR (b ILIKE ?)'],
            ['+foo OR x:1', `${tsv} OR x ILIKE ?`],
            ['x:1 OR +foo AND y:2', `x ILIKE ? OR ${tsv} AND y ILIKE ?`],
            ['+foo OR -bar', `${tsv} OR NOT ${tsv}`],
            ['-foo (a:1 OR b:2)', `NOT ${tsv} AND (a ILIKE ? OR b ILIKE ?)`],
        ];
        for (const [fql, expected] of cases) {
            it(`Parse: ${fql}`, () => {
                expect(sql(fql)).to.equal(expected);
            })
        }

        it('Parse: one parenthesised group per free-text term (TYR listings)', () => {
            const data = new FQLParser({ caseInsensitive: true })
                .parse('(name:*prueba* OR description:*prueba*) (name:*julia* OR description:*julia*)');
            const { query, bindings } = new SQLParser('rule', 'pg').parse(data);

            expect(query).to.equal('(name ILIKE ? OR description ILIKE ?) AND (name ILIKE ? OR description ILIKE ?)');
            expect(bindings).to.deep.equal(['%prueba%', '%prueba%', '%julia%', '%julia%']);
        })
    })

    describe('Nested JSONB fields', () => {
        it('Parse: {{path}} alias generates a #>> path query', () => {
            const data = new FQLParser({ aliases: { "*": "data#>>'{{path}}'" }, caseInsensitive: true }).parse('pid.name:jua*');
            const { query, bindings } = new SQLParser('entities').parse(data);

            expect(query.trim()).to.equal(`data#>>'{"pid","name"}' ILIKE ?`);
            expect(bindings).to.deep.equal(['jua%']);
        })
    })

    describe('Global search options', () => {
        const sql = (q, options, table = 'entities') => new SQLParser(table, 'pg', options)
            .parse(new FQLParser({ allowGlobalSearch: true }).parse(q));
        const clean = (query) => query.replace(/\s+/g, ' ').trim();

        it('Parse: default keeps converting the whole row', () => {
            const { query, bindings } = sql('+texto');
            expect(clean(query)).to.equal('to_tsvector("entities"::text) @@ to_tsquery(?)');
            expect(bindings).to.deep.equal(['texto']);
        })

        it('Parse: globalSearchColumn uses a stored tsvector column', () => {
            expect(clean(sql('+texto', { globalSearchColumn: 'search_vector' }).query)).to.equal('"search_vector" @@ to_tsquery(?)');
            expect(clean(sql('-texto', { globalSearchColumn: 'search_vector' }).query)).to.equal('NOT "search_vector" @@ to_tsquery(?)');
            expect(clean(sql('+texto', { globalSearchColumn: 'entities.search_vector' }).query)).to.equal('"entities"."search_vector" @@ to_tsquery(?)');
        })

        it('Parse: globalSearchColumn does not need a table name', () => {
            const { query } = sql('+texto', { globalSearchColumn: 'search_vector' }, undefined);
            expect(clean(query)).to.equal('"search_vector" @@ to_tsquery(?)');
        })

        it('Parse: globalSearchConfig sets the text search configuration', () => {
            expect(clean(sql('+jua*', { globalSearchColumn: 'search_vector', globalSearchConfig: 'simple' }).query))
                .to.equal(`"search_vector" @@ to_tsquery('simple', ?)`);
            expect(clean(sql('+jua*', { globalSearchConfig: 'pg_catalog.simple' }).query))
                .to.equal(`to_tsvector('pg_catalog.simple', "entities"::text) @@ to_tsquery('pg_catalog.simple', ?)`);
        })

        it('Parse: global search options combine with other conditions', () => {
            const { query, bindings } = sql('name:a OR -texto', { globalSearchColumn: 'search_vector', globalSearchConfig: 'simple' });
            expect(clean(query)).to.equal(`name LIKE ? OR NOT "search_vector" @@ to_tsquery('simple', ?)`);
            expect(bindings).to.deep.equal(['a', 'texto']);
        })
    })

    describe('Security', () => {

        it('Parse: rejects invalid table names in fulltext queries', () => {

            const parser = new FQLParser({ allowGlobalSearch: true });

            const data = parser.parse('+testing')

            expect(() => new SQLParser('users; DROP TABLE users; --').parse(data)).to.throw('Invalid table name');

        })

        it('Parse: rejects invalid logic operators', () => {

            const parser = new SQLParser('users');

            expect(() => parser.parse([
                {
                    key: 'name',
                    operator: 'LIKE',
                    value: 'john',
                    logic: 'OR 1=1'
                }
            ])).to.throw('Invalid logic operator');

        })

        it('Parse: rejects unknown element types', () => {
            const parser = new SQLParser('users');

            expect(() => parser.parse(['bad-element'])).to.throw('Unknown type detected in qry');
        })

        it('Parse: rejects non array query object', () => {
            const parser = new SQLParser('users');

            expect(() => parser.parse({ key: 'name' })).to.throw('Expected query object array');
        })

        it('Parse: rejects fulltext on unsupported dialect', () => {
            const parser = new SQLParser('users', 'mysql');

            expect(() => parser.parse([
                {
                    operator: 'plain_+',
                    value: 'testing',
                    logic: 'AND'
                }
            ])).to.throw("does not support: global searching");
        })

    })

})

