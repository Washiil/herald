<script lang="ts">
	import * as AlertDialog from "#lib/components/ui/alert-dialog/index.js";

	/** Asks before something that can't be undone. */
	let {
		open = $bindable(false),
		title,
		description,
		confirm = "Confirm",
		dismiss = "Cancel",
		onconfirm,
	}: {
		open?: boolean;
		title: string;
		description: string;
		confirm?: string;
		/** The button that backs out: worth renaming where `confirm` is itself a cancelling (Cancel the task). */
		dismiss?: string;
		onconfirm: () => void;
	} = $props();
</script>

<AlertDialog.Root bind:open>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>{title}</AlertDialog.Title>
			<AlertDialog.Description>{description}</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>{dismiss}</AlertDialog.Cancel>
			<AlertDialog.Action
				class="bg-destructive text-white hover:bg-destructive/90"
				onclick={() => {
					open = false;
					onconfirm();
				}}>{confirm}</AlertDialog.Action
			>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
