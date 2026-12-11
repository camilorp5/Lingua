import { Fragment } from 'react';
import { t } from './index.js';

// Frase traducida con elementos dentro (negritas, enlaces...):
// <T k="¿{word} significa “{statement}”?" vars={{ word: <strong>{w}</strong>, statement }} />
export default function T({ k, vars = {} }) {
  return t(k).split(/(\{\w+\})/g).map((part, index) => {
    const name = part.match(/^\{(\w+)\}$/)?.[1];
    return <Fragment key={index}>{name && name in vars ? vars[name] : part}</Fragment>;
  });
}
