<script lang="ts">
  import PageTitle from '#lib/PageTitle.svelte';
  import { page } from '$app/state';
  import type { PageData } from './$types';
  import Journal from '#lib/Journal.svelte';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();
</script>

<PageTitle title={`Journals for ${page.params.year}-${page.params.month}`} />

<h1 class="sr-only">
  Journals for <time datetime="{page.params.year}-{page.params.month}"
    >{page.params.year}-{page.params.month}</time>
</h1>
<div class="prose mt-2 flex w-full flex-col justify-center gap-8">
  {#each data.posts as journal}
    <Journal {...journal} />
  {:else}
    <span class="text-center font-medium text-2xl text-gray-700">
      No posts for this month!
    </span>
  {/each}
</div>
