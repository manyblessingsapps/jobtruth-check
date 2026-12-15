// Feedback form
const feedbackForm = document.getElementById('feedbackForm');
const feedbackStatus = document.getElementById('feedbackStatus');

if (feedbackForm && feedbackStatus) {
  feedbackForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const submitButton = feedbackForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    submitButton.textContent = 'Sending...';

    try {
      const response = await fetch(feedbackForm.action, {
        method: 'POST',
        body: new FormData(feedbackForm),
        headers: {
          Accept: 'application/json'
        }
      });

      if (response.ok) {
        feedbackForm.reset();
        feedbackStatus.textContent = 'Thank you! Your feedback has been sent.';
      } else {
        feedbackStatus.textContent = 'Something went wrong. Please try again.';
      }
    } catch (error) {
      feedbackStatus.textContent = 'Something went wrong. Please try again.';
    }

    submitButton.disabled = false;
    submitButton.textContent = 'Send Feedback';
  });
}
