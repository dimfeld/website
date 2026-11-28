<script lang="ts">
  import { page } from '$app/state';
  import type { PageData } from './$types';
  import Article from '../_Article.svelte';

  interface Props {
    data: PageData;
  }

  let { data }: Props = $props();

  let post = $derived(data.post);

  let imageUrl = $derived.by(() => {
    let { cardImage } = post;
    if (cardImage?.startsWith('http')) {
      return cardImage;
    } else if (cardImage) {
      return `${page.url.origin}/images/${cardImage}`;
    } else {
      return `${page.url.origin}/writing/${post.id}.og-image.png`;
    }
  });

  let cardType = $derived(post.cardType || 'summary_large_image');
</script>

<svelte:head>
  <link rel="canonical" href="https://imfeld.dev/writing/{post.id}" />
  <meta
    name="Description"
    content={[`${post.title} by Daniel Imfeld`, post.summary]
      .filter(Boolean)
      .join(' - ')} />
  {#if post.tags}
    <meta name="keywords" content={post.tags.join(', ')} />
  {/if}
  <meta property="og:title" content={post.title} />
  <meta name="twitter:title" content={post.title} />
  <meta name="twitter:creator" content="@dimfeld" />
  <meta property="og:type" content="article" />
  <meta property="og:description" content={post.summary} />
  <meta name="twitter:description" content={post.summary} />
  <meta name="twitter:card" content={cardType} />
  <meta name="twitter:image" content={imageUrl} />
  <meta property="og:image" content={imageUrl} />
</svelte:head>

<div class="my-4 sm:mx-16">
  <Article {...post} />
</div>
