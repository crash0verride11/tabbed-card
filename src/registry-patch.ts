function patchRegistryForMwc(registry: CustomElementRegistry) {
  const originalDefine = registry.define;
  registry.define = function (
    tagName: string,
    ctor: CustomElementConstructor,
    options?: ElementDefinitionOptions,
  ) {
    if (tagName.startsWith("mwc") && registry.get(tagName)) {
      // <mwc-*> element is already registered, do not attempt to re-define
      return;
    }
    originalDefine.call(registry, tagName, ctor, options);
  };
}

patchRegistryForMwc(customElements);

export {};
