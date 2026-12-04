// Disable TLS verification for development (same as other files)
process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0'
process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0'

// Uncomment to disable debug logging.
//console.debug = () => {} // No-op function

// Print console.warn() in yellow and console.error() in red when stderr is a terminal (respects NO_COLOR).
const { format } = require('node:util')
const { RED, YELLOW, RESET } = require('./colors')

function colorize(log, color) {
  return (...args) => {
    if (!process.stderr.isTTY || process.env.NO_COLOR) return log(...args)
    // Re-apply the color after any RESET inside the message, so embedded colors don't end it early.
    log(`${color}${format(...args).replaceAll(RESET, RESET + color)}${RESET}`)
  }
}

console.warn = colorize(console.warn, YELLOW)
console.error = colorize(console.error, RED)

process.removeAllListeners('warning')
process.on('warning', (warning) => {
  // For  now only suppress the specific TLS warning for this project.
  if (warning.name === 'Warning' && warning.message.includes('NODE_TLS_REJECT_UNAUTHORIZED')) {
    return
  }

  // Show other warnings
  console.warn(warning.name + ': ' + warning.message)
})
