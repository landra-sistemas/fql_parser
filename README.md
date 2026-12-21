# FQL (Fast Query Language) Parser
Tool to convert searchstring (key:value ...) to SQL WHERE set of conditions


El proyecto se encuentra en desarrollo. Su objetivo es el de convertir a SQL (básico o knex) querys de tipo searchstring:

```
test1:asdf AND (columna:valor_a_buscar OR test:1,2,3)
```

Requiere Node.js >= 20.19.

## Sintáxis

- Búsqueda sencilla

`clave:valor`

- Negar búsqueda

`clave!:valor`

- Mayor que

`clave>:valor`

- Menor que

`clave<:valor`

- Rango de valores

`clave:[valor1 TO valor2]`

- Múltiples valores

`clave:valor1,valor2,valor3`

- Condiciones con espacios

`clave:"condición larga con espacios"`

- Búsqueda global incluyente

`+texto`
- Búsqueda global excluyente

`-texto`


## Opciones

El sistema dispone de las siguientes opciones:

- `aliases`: Objeto cuya clave es la tabla a la que aplica y su valor es un mapa de columnas->aliases
```json
{
    "table": {
        "*": "data->>'{{key}}'",
        "column1": "column1_modified::text",
        "column2": "column2::text",
    },
}

```
`*` -> Wildcard utilizado para aplicar el alias a todas las columnas de la tabla

`{{key}}` -> Reemplaza el alias con la clave utilizada en la consulta

`{{path}}` -> Reemplaza el alias con la clave convertida en ruta JSONB de PostgreSQL: `pid.name` → `{"pid","name"}`. Para campos anidados en una columna `jsonb`:
```js
new FQLParser({ aliases: { "*": "data#>>'{{path}}'" } }).parse("pid.name:jua*");
// key: data#>>'{"pid","name"}'  (con {{key}} y ->> sería data->>'pid.name', una clave literal "pid.name")
```
Los tramos numéricos sirven como índice de array (`items.0.code`). Una clave sin puntos da el mismo resultado que `data->>'{{key}}'`. Ninguno de los dos placeholders necesita escapado: la clave ya está validada (ver [Validación de claves](#validación-de-claves)). Para que las búsquedas por campo sean rápidas en tablas grandes, crea índices de expresión sobre las rutas más consultadas (por ejemplo, con `pg_trgm` para `ILIKE`).

- `allowedKeys`: Lista cerrada de claves que se pueden consultar, tal como las escribe el usuario (antes de aplicar `aliases`). Cualquier otra clave lanza `InvalidKeyError` (`Key not allowed: <clave>`). Recomendado cuando la FQL la escribe el usuario final: sin ella, una clave sin alias se inserta como columna y puede referenciar cualquier columna visible en la consulta.
```js
new FQLParser({ allowedKeys: ["name", "pid.name"], aliases: { "*": "data->>'{{key}}'" } });
```
- `allowGlobalSearch`: Permite la utilización de las búsquedas globales (+xxx -yyy) ya que no funcionan en todos los sistemas de Bases de datos. (Actualmente solo postgres)
- `caseInsensitive`: Permite la utilización de ILIKE en las búsquedas para hacer que las búsquedas sean _case insensitive_. (Actualmente solo postgres)
- `maxInputLength`: Longitud máxima permitida para la query de entrada. Default: `10000`
- `maxRegexIterations`: Límite de iteraciones del parser por regex para evitar casos patológicos. Default: `20000`
- `parseTimeoutMs`: Tiempo máximo de parseo en milisegundos antes de abortar. Default: `200`
- `maxDepth`: Profundidad máxima de anidamiento de paréntesis permitida. Default: `10`
- `maxParenthesesGroups`: Número máximo de grupos de paréntesis a procesar por parseo. Default: `100`
- `maxValueLength`: Longitud máxima permitida para valores parseados. Default: `4000`

### Opciones de `SQLParser` / `KnexParser`

`new SQLParser(table, dialect = "pg", options)` (igual en `KnexParser`). Las opciones configuran la búsqueda global (`+texto` / `-texto`, solo PostgreSQL):

- `globalSearchColumn`: Columna `tsvector` contra la que se busca: `"search_vector" @@ to_tsquery(?)`. Admite `tabla.columna`. Sin ella se mantiene el comportamiento anterior, `to_tsvector("tabla"::text) @@ to_tsquery(?)`, que convierte la fila entera a texto en cada consulta y no puede usar índices: no escala en tablas grandes.
- `globalSearchConfig`: Configuración de búsqueda de texto: `to_tsquery('simple', ?)`. Sin `globalSearchColumn` se aplica también a `to_tsvector`. Para códigos y nombres propios conviene `simple`, que no aplica stemming ni elimina stopwords.

Las dos opciones deben ser identificadores SQL (`[A-Za-z_][A-Za-z0-9_]*`, con `.` entre partes); si no lo son, lanzan `TypeError`.

```js
new KnexParser("entities", "pg", { globalSearchColumn: "search_vector", globalSearchConfig: "simple" });
// +jua* -> "search_vector" @@ to_tsquery('simple', ?)   bindings: ["jua:*"]
```

Ejemplo de columna e índice para documentos en `data jsonb` (PostgreSQL 12+). La configuración tiene que ser la misma que en `globalSearchConfig`:

```sql
ALTER TABLE entities ADD COLUMN search_vector tsvector
    GENERATED ALWAYS AS (jsonb_to_tsvector('simple', data, '["string"]')) STORED;
CREATE INDEX entities_search_vector_idx ON entities USING GIN (search_vector);
```

### Validación de claves

La clave (`clave` en `clave:valor`) acaba dentro del SQL, directamente o a través de `{{key}}` en un alias, así que solo se aceptan claves con este formato:

- Letras ASCII, dígitos y `_`, empezando por letra o `_`.
- Tramos separados por un único `.` o `-` (`pid.name`, `items.0.code`, `x-request-id`).

Cualquier otra clave (comillas, paréntesis, espacios, `--`, `$`, `?`, caracteres no ASCII como `año`, etc.) lanza `InvalidKeyError` con código `INVALID_KEY`, aunque esté en `allowedKeys`.

### Sanitización de valores

- Se eliminan comillas dobles y `?` para mantener la semántica histórica del parser.
- `*` se convierte a `%` en búsquedas normales y a `:*` en búsquedas globales.
- En búsquedas globales (`+texto` / `-texto`) se eliminan operadores especiales de `tsquery` para evitar entradas conflictivas.
- Se eliminan caracteres de control y se aplica límite de longitud configurable (`maxValueLength`).

## Errores

El parser lanza errores explícitos cuando detecta entradas inválidas.

### Códigos de error

- `UNSUPPORTED_DIALECT`: El dialecto no soporta la funcionalidad solicitada (por ejemplo, búsqueda global fuera de PostgreSQL)
- `INVALID_QUERY`: La estructura de entrada no es válida para ser parseada
- `INVALID_IDENTIFIER`: El identificador de tabla no cumple el formato permitido
- `INVALID_KEY`: La clave de una condición no cumple el formato permitido o no está en `allowedKeys` (`InvalidKeyError`, con la clave en `error.key`)
- `INVALID_LOGIC_OPERATOR`: El operador lógico no está en la whitelist (`AND`, `OR`)

### Errores de validación de constructor

- `FQLParser`: lanza `TypeError` si `options` no es objeto, si `aliases` no es objeto, si `allowedKeys` no es un array de strings, si flags booleanas no son booleanas o si límites numéricos no son enteros positivos.
- `SQLParser`: lanza `TypeError` si `table` se informa con tipo inválido, si `dialect` no es string, si el `dialect` no está soportado, si `options` no es objeto o si `globalSearchColumn` / `globalSearchConfig` no son identificadores válidos.

## Operadores exportados

El paquete exporta constantes para evitar magic strings:

- `SQL_OPERATORS`: `LIKE`, `ILIKE`, `NOT LIKE`, `NOT ILIKE`, `>`, `<`, `BETWEEN`, `NOT BETWEEN`, `IN`, `NOT IN`
- `LOGICAL_OPERATORS`: `AND`, `OR`
- `QUERY_OPERATORS`: `:`, `!:`, `>:`, `<:`
- `SPECIAL_OPERATORS`: `plain_+`, `plain_-`


