/** node:path for the web build. pathe accepts both C:\x and /x and always answers with "/", which Windows accepts too. */
import * as pathe from 'pathe';

const api = { ...pathe, sep: '/' };
export default api;
export const { join, dirname, basename, extname, isAbsolute, relative, resolve, normalize } = pathe;
export const sep = '/';
