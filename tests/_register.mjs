/**
 * tests/_register.mjs — 通过 module.register 装载解析钩子
 * 用法：node --experimental-strip-types --import ./tests/_register.mjs --test "tests/*.test.ts"
 */
import { register } from 'node:module'
import { pathToFileURL } from 'node:url'

register('./_resolve.mjs', pathToFileURL(import.meta.filename))
