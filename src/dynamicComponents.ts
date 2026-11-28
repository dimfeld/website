import { mount, unmount, type Component } from 'svelte';
import camelCase from 'just-camel-case';

/** Interactive components that content can embed with `<div data-component="Name" data-prop-foo="...">`. */
const components: Record<string, () => Promise<{ default: Component<any> }>> = {
  ReadingSince: () => import('./interactive/ReadingSince.svelte'),
  Slider: () => import('./interactive/Slider.svelte'),
  Roller: () => import('./interactive/Roller.svelte'),
  SwrXstateExample: () => import('./interactive/SwrXstate.svelte'),
};

async function instantiateComponent(element: Element) {
  try {
    let component: Component<any> | null = null;
    let props: Record<string, string> = {};
    for (let attr of element.getAttributeNames()) {
      let value = element.getAttribute(attr);
      if (!value) {
        continue;
      }

      if (attr === 'data-component') {
        let componentImporter = components[value];
        if (componentImporter) {
          component = (await componentImporter()).default;
        } else {
          console.error(`Unknown dynamic component ${value}`);
        }
      } else if (attr.startsWith('data-prop-')) {
        let propName = attr.slice('data-prop-'.length);
        props[camelCase(propName)] = value;
      }
    }

    if (!component) {
      return;
    }

    let instance = mount(component, { target: element, props });
    element.classList.add('has-component');
    return instance;
  } catch (e) {
    console.error(e);
  }
}

/** Mount all the dynamic components in the page. Returns a function that unmounts them. */
export default async function instantiateComponents() {
  let divs = Array.from(document.querySelectorAll('[data-component]'));
  let instances = await Promise.all(
    divs.map((div) => instantiateComponent(div))
  );

  return () => {
    for (let instance of instances) {
      if (!instance) {
        continue;
      }

      try {
        unmount(instance);
      } catch (e) {
        console.error(e);
      }
    }
  };
}
