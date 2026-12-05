const { AsyncLocalStorage } = require('node:async_hooks');
const context = new AsyncLocalStorage();

// Every zone write uses a transaction so actor + row history commit together.
// Existing explicit transactions keep the same connection and request identity.
function install(pool) {
    const connect = pool.connect.bind(pool);
    const query = pool.query.bind(pool);
    pool.connect = function (callback) {
        if (callback) return connect(callback);
        return connect().then(client => {
            if (!client.auditWrapped) {
                const clientQuery = client.query.bind(client);
                client.query = async function (sql, ...args) {
                    const result = await clientQuery(sql, ...args);
                    if (/^\s*BEGIN\b/i.test(typeof sql === 'string' ? sql : sql.text)) {
                        await clientQuery("SELECT set_config('seat.actor', $1, true)",
                            [JSON.stringify(context.getStore() || { username: 'system', action: 'system' })]);
                    }
                    return result;
                };
                client.auditWrapped = true;
            }
            return client;
        });
    };
    pool.query = async function (sql, ...args) {
        const statement = typeof sql === 'string' ? sql : sql.text;
        if (!/\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+seat_zones\b/i.test(statement)) {
            return query(sql, ...args);
        }
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const result = await client.query(sql, ...args);
            await client.query('COMMIT');
            return result;
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally { client.release(); }
    };
}

module.exports = { context, install };
