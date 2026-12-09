import plugin from 'tailwindcss/plugin';

export default plugin(function ({ addVariant, e }) {

    addVariant('scrolled', ({ modifySelectors, separator }) => {
        modifySelectors(({ selector }) => {
            return `.scrolled .${e(`scrolled${separator}`)}${selector.substr(1)}`;
        });
    });

});
