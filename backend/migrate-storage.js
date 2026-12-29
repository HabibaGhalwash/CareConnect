const fs = require('fs');
const path = require('path');
const supabase = require('./config/storage');

const types = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.pdf': 'application/pdf',
  '.m4a': 'audio/mp4', '.webm': 'audio/webm', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg'
};

async function migrate(folder) {
  const directory = path.join(__dirname, folder);

  if (!fs.existsSync(directory)) return;

  for (const name of fs.readdirSync(directory)) {
    if (name.startsWith('.')) continue;

    const filePath = path.join(directory, name);

    const contentType = types[path.extname(name).toLowerCase()];
    if (!contentType || !fs.lstatSync(filePath).isFile()) continue;

    const { error } = await supabase.storage
      .from('careconnect-uploads')
      .upload(
        `${folder}/${name}`,
        fs.readFileSync(filePath),
        { contentType, upsert: false }
      );

    if (error && String(error.statusCode) !== '409') {
      console.error('Upload failed in', folder);
      process.exitCode = 1;
    }
  }
}

async function main() {
  await migrate('images');
  await migrate('uploads');
}

main().catch(() => {
  console.error('Storage migration failed');
  process.exitCode = 1;
});