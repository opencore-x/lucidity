const { Model, appSchema, tableSchema } = require('@nozbe/watermelondb');
const { schemaMigrations, addColumns } = require('@nozbe/watermelondb/Schema/migrations');
const columns = {
  projects: [{ name: 'name', type: 'string' }, { name: 'owner', type: 'string' }],
  tasks: [
    { name: 'title', type: 'string' }, { name: 'description', type: 'string' },
    { name: 'project_id', type: 'string' }, { name: 'parent_id', type: 'string', isOptional: true },
    { name: 'status', type: 'string' }, { name: 'due_at', type: 'number', isOptional: true },
    { name: 'deleted_at', type: 'number', isOptional: true }, { name: 'deletion_batch', type: 'string', isOptional: true },
    { name: 'occurrence', type: 'number' }, { name: 'recurring', type: 'boolean' },
  ],
  recoveries: [{ name: 'entity_id', type: 'string' }, { name: 'table_name', type: 'string' }, { name: 'intent', type: 'string' }, { name: 'reason', type: 'string' }],
  completions: [{ name: 'task_id', type: 'string' }, { name: 'occurrence', type: 'number' }],
};
const classes = Object.keys(columns).map(table => {
  class Record extends Model {}
  Record.table = table;
  for (const { name } of columns[table].concat(table === 'tasks' ? [{ name: 'priority' }] : [])) {
    Object.defineProperty(Record.prototype, name, {
      get() { return this._getRaw(name); },
      set(value) { this._setRaw(name, value); },
    });
  }
  return Record;
});
function schema(version = 1) {
  return appSchema({ version, tables: Object.entries(columns).map(([name, fields]) =>
    tableSchema({ name, columns: fields.concat(name === 'tasks' && version >= 2 ? [{ name: 'priority', type: 'number' }] : []) })
  ) });
}
const migrations = schemaMigrations({ migrations: [{ toVersion: 2, steps: [addColumns({ table: 'tasks', columns: [{ name: 'priority', type: 'number' }] })] }] });
module.exports = { schema, migrations, classes, columns };
