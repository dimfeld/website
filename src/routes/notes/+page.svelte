<script lang="ts">
  import PageTitle from '#lib/PageTitle.svelte';
  import { searchContext } from '#lib/search/index.js';
  import PostList from '../_PostList.svelte';

  const { activePosts } = searchContext();
</script>

<PageTitle title="Notes" />

<svelte:head>
  <meta name="Description" content="Notes by Daniel Imfeld" />
</svelte:head>

<PostList base="notes" posts={$activePosts} useUpdatedDate={true} />

<div class="mt-8 text-center sm:hidden">
  <a href="/rss/notes.xml">Notes RSS Feed</a>
</div>
