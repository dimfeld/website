<script lang="ts">
  import { journalLink } from './transforms.js';
  import ArticleFooter from './ArticleFooter.svelte';

  interface Props {
    id: string;
    title: string;
    content: string;
    titleElement?: string;
    showFooter?: boolean;
  }

  let {
    id,
    title,
    content,
    titleElement = 'h2',
    showFooter = false
  }: Props = $props();

  let link = $derived(journalLink(id));
</script>

<div class="mb-12 px-4 font-serif sm:px-0">
  <article class="pkm-page" {id}>
    <div class="mb-4 leading-tight">
      <svelte:element this={titleElement} class="inline font-sans">
        {title}
      </svelte:element>
      <a class="header-anchor" href={link}>🔗</a>
    </div>

    <div class="content prose">
      {@html content}
    </div>
  </article>

  {#if showFooter}
    <ArticleFooter />
  {/if}
</div>
