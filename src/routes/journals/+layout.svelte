<script lang="ts">
  import type { LayoutData } from './$types';
  import JournalNav from './JournalNav.svelte';

  interface Props {
    data: LayoutData;
    children?: import('svelte').Snippet;
  }

  let { data, children }: Props = $props();
</script>

<div class="flex flex-col-reverse px-2 sm:flex-row sm:justify-center sm:gap-4">
  <JournalNav counts={data.counts} />
  <main>
    {@render children?.()}
  </main>
</div>
