<script lang="ts">
  import PageTitle from '#lib/PageTitle.svelte';
  import { page } from '$app/state';
  import Journal from '#lib/Journal.svelte';
  import type { PageData } from './$types';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();
</script>

<PageTitle title={`Journal ${page.params.id}`} />

<h1 class="sr-only">
  Journals for <time datetime={page.params.id}>{page.params.id}</time>
</h1>

<div class="prose pt-2">
  <Journal {...data.post} showFooter />
</div>
