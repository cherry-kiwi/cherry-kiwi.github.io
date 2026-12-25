# Preserve Liquid snippets in browser-authored content as literal text.
Jekyll::Hooks.register :documents, :pre_render do |doc, _|
  if doc.data['archive_edit']
    doc.content = doc.content.gsub('{%', '&#123;%').gsub('{{', '&#123;{')
  end
end
Jekyll::Hooks.register :site, :after_init do |site|
  prefs = JSON.parse(File.read(File.join(site.source, '_data/archive.json')))
  site.config['title'] = prefs['name']
  site.config['author'] = prefs['nick']
  site.config['description'] = prefs['intro']
end

# Keep Jekyll's existing permalink timezone while displaying Korean calendar dates.
module ArchiveTime
  def archive_kst(value, format)
    value.to_time.getlocal('+09:00').strftime(format)
  end
end
Liquid::Template.register_filter(ArchiveTime)
