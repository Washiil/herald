<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import { taskColumns } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import TaskActions from "#lib/components/task-actions.svelte";
	import { renderComponent } from "#lib/components/ui/data-table/index.js";
	import { queries } from "#lib/queries.ts";

	const tasks = createQuery(() => queries.tasks());
	const columns = taskColumns({ id: "actions", header: "", cell: ({ row }) => renderComponent(TaskActions, { task: row.original }) });
</script>

<DataTable label="tasks" data={tasks.data} error={tasks.error} {columns} filterable empty="No tasks are active, and none ended this week." />
