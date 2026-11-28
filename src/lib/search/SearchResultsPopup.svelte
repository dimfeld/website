<script lang="ts">
  import type { PostInfo } from '#lib/content-types.js';

  interface Props {
    baseUrl: string;
    posts: PostInfo[] | null;
    onclick?: () => void;
  }

  let { baseUrl, posts, onclick }: Props = $props();
</script>

{#each posts ?? [] as result}
  <a
    class="block px-4 py-2 text-sm leading-5 text-gray-700 hover:bg-gray-100
    hover:text-gray-900 focus:bg-gray-100 focus:text-gray-900 focus:outline-none"
    onclick={() => onclick?.()}
    href="{baseUrl}/{result.id}">
    {result.title}
  </a>
{:else}
  <div class="block px-4 py-2 text-sm leading-5 text-gray-700">No results</div>
{/each}
