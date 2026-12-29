import React, { useEffect, useState } from 'react';
import axios from 'axios';
import { API_BASE } from '../services/api';

// A pending listing needs the owner's or moderator's bearer credential.
export default function ListingImage({ src, alt, ...props }) {
  const [link, setLink] = useState(null);
  const remote = src?.startsWith(API_BASE + '/images/') || src?.startsWith(API_BASE + '/uploads/chat-');
  useEffect(() => {
    if (!remote) return;
    const controller = new AbortController();
    axios.get(src, { headers: { 'X-File-Link': '1' }, signal: controller.signal })
      .then(({ data }) => setLink({ src, url: data.url }))
      .catch(() => {});
    return () => controller.abort();
  }, [remote, src]);
  const url = remote ? (link?.src === src ? link.url : undefined) : src;
  return <img {...props} src={url} alt={alt} />;
}
