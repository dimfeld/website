<script lang="ts">
  import { page } from '$app/state';
  import type { PageData } from './$types';
  import Article from '../../writing/_Article.svelte';
  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();
  let note = $derived(data.note);

  let imageUrl = $derived.by(() => {
    let { cardImage } = note;
    if (cardImage?.startsWith('http')) {
      return cardImage;
    } else if (cardImage) {
      return `${page.url.origin}/images/${cardImage}`;
    } else {
      return `${page.url.origin}/notes/${note.id.replace(/\//g, '_')}.og-image.png`;
    }
  });

  let cardType = $derived(note.cardType || 'summary_large_image');
</script>

<svelte:head>
  <link rel="canonical" href="https://imfeld.dev/notes/{note.id}" />
  <meta
    name="Description"
    content={[`${note.title} by Daniel Imfeld`, note.summary]
      .filter(Boolean)
      .join(' - ')} />
  {#if note.tags}
    <meta name="keywords" content={note.tags.join(', ')} />
  {/if}
  <meta property="og:title" content={note.title} />
  <meta name="twitter:title" content={note.title} />
  <meta name="twitter:creator" content="@dimfeld" />
  <meta property="og:type" content="article" />
  <meta property="og:description" content={note.summary} />
  <meta name="twitter:description" content={note.summary} />
  <meta name="twitter:card" content={cardType} />
  {#if imageUrl}
    <meta name="twitter:image" content={imageUrl} />
    <meta property="og:image" content={imageUrl} />
  {/if}
</svelte:head>

<div class="my-4 sm:mr-16">
  <Article {...note} />
</div>
