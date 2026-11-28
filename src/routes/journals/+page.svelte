<script lang="ts">
  import PageTitle from '#lib/PageTitle.svelte';
  import Journal from '#lib/Journal.svelte';
  import type { PageData } from './$types';
  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();
</script>

<PageTitle title="Journals" />

<div class="prose mt-2 flex w-full flex-col items-stretch gap-8">
  {#each data.journals as post}
    <Journal {...post} />
  {/each}
</div>
