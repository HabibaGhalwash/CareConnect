const supabase = require('./config/storage');

async function testStorage() {
  const { data, error } = await supabase.storage
    .from('careconnect-uploads')
    .list();

  if (error) {
    console.error('Storage check failed');
  } else {
    console.log('Storage connected successfully!');
    console.log('Files:', data.length);
  }
}

testStorage();