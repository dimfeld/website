<script>
  import ArticleFooter from '#lib/ArticleFooter.svelte';
  import { tick } from 'svelte';
  import PageTitle from '#lib/PageTitle.svelte';
  import instantiateComponents from '../../dynamicComponents.js';
  /**
   * @typedef {Object} Props
   * @property {any} title
   * @property {any} [date]
   * @property {any} [updated]
   * @property {any} [confidence]
   * @property {any} [source]
   * @property {any} type
   * @property {any} content
   * @property {boolean} [showFooter]
   * @property {string} [titleElement]
   */

  /** @type {Props} */
  let {
    title,
    date = undefined,
    updated = undefined,
    confidence = undefined,
    source = undefined,
    type,
    content,
    showFooter = true,
    titleElement = 'h1'
  } = $props();
  $effect(() => {
    // Read `content` so that the dynamic components are mounted again when it changes.
    // oxlint-disable-next-line no-unused-expressions
    content;

    let cancelled = false;
    let destroy;
    // Wait for the DOM to update with the new content.
    tick()
      .then(() => instantiateComponents())
      .then((d) => {
        if (cancelled) {
          d();
        } else {
          destroy = d;
        }
      });

    return () => {
      cancelled = true;
      destroy?.();
    };
  });
</script>

<PageTitle {title} />

<article
  class:pkm-page={source === 'pkm'}
  class:font-serif={type === 'post'}
  class:note={type === 'note'}
  class="prose mb-12 px-4 sm:px-0">
  <div class="mb-4 leading-tight">
    <svelte:element this={titleElement} class="mb-1 font-serif"
      >{title}</svelte:element>

    <div>
      {#if date?.valueOf()}
        Written
        <time>{date.slice(0, 10)}</time>
      {/if}
      {#if updated?.valueOf() && updated.valueOf() !== date?.valueOf()}
        &mdash; Updated
        <time>{updated.slice(0, 10)}</time>
      {/if}
    </div>

    {#if confidence}
      <p class="border border-gray-300 bg-gray-100 p-4">
        Confidence: {confidence}
      </p>
    {/if}
  </div>

  <div class="content" class:note={type === 'note'}>
    {@html content}
  </div>

  {#if showFooter}
    <ArticleFooter />
  {/if}
</article>
