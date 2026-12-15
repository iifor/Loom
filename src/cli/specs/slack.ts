export const TEXT_FILE =
  'Pass multiline text as a file with --text-file <path> (- reads stdin), not a heredoc: heredocs can hang the shell when macOS pipe memory is low.'
export const SLACK_MENTION =
  "Mention a person with <@USERID>; ping a channel with <!here>, <!channel> or <!everyone>, a user group with <!subteam^GROUPID>. A read shows mentions the same way, as `<@USERID|Name>` (`<@USERID>` with no name), `<!subteam^GROUPID|@team>` and `<#CHANNELID|name>`, so copying one pings (a channel's becomes a link); a read's `@here`, `@channel` or `@everyone` is plain words and pings no one."
export const SLACK_MARKDOWN =
  "Text is Markdown: bold is **text** (Slack's *text* comes out italic), and a mention inside `code` stays plain text."
